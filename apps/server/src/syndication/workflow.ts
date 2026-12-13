import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Bindings } from "../env";
import { assertSafeDeployWebhookUrl } from "../http-url";
import { D1PostRepository } from "../posts/post-repo";
import type { PostRecord } from "../posts/types";
import { activeSession } from "./account";
import { confirmedPost, DeliveryError, publish } from "./bluesky";

export interface Delivery {
  status: "pending" | "sending" | "failed" | "published";
  updated_at: string;
  error: string | null;
  url: string | null;
  attempt: number;
  write_did: string | null;
}
type Job = { postId: string; attempt: number };

export function delivery(db: D1Database, postId: string) {
  return db
    .prepare(
      "SELECT status,updated_at,error,url,attempt,write_did FROM bluesky_deliveries WHERE post_id=? AND status!='skipped'",
    )
    .bind(postId)
    .first<Delivery>();
}

async function finish(db: D1Database, job: Job, error: string | null, url: string | null = null) {
  await db
    .prepare(`UPDATE bluesky_deliveries SET status=?,updated_at=?,error=?,url=?
    WHERE post_id=? AND attempt=? AND status IN ('pending','sending')`)
    .bind(
      url ? "published" : "failed",
      new Date().toISOString(),
      error,
      url,
      job.postId,
      job.attempt,
    )
    .run();
}

const windowMs = 15 * 60_000;
const timeoutMessage = "Public permalink was unavailable after 15 minutes.";
const interrupted = "Syndication interrupted. Check Bluesky before retrying.";

// A crash can occur before Workflow creation or after claiming a send. Only
// expose a manual retry; never infer that an interrupted write was rejected.
export async function expireDeliveries(db: D1Database, now = Date.now()) {
  await db
    .prepare(`UPDATE bluesky_deliveries SET status='failed',updated_at=?,error=CASE
    WHEN status='sending' THEN ? WHEN attempt=0 THEN 'Permalink checks did not start.' ELSE ? END
    WHERE status IN ('pending','sending') AND
    ((status='pending' AND updated_at<=?) OR (status='sending' AND updated_at<=?))`)
    .bind(
      new Date(now).toISOString(),
      interrupted,
      timeoutMessage,
      new Date(now - windowMs).toISOString(),
      new Date(now - 5 * 60_000).toISOString(),
    )
    .run();
}

export async function schedule(env: Bindings, post: PostRecord, retryAttempt?: number) {
  if (post.deletedAt || post.status !== "published") return false;
  const now = new Date().toISOString();
  // Publication triggers create attempt zero in the same transaction as the post.
  const result =
    retryAttempt === undefined
      ? env.DB.prepare(`UPDATE bluesky_deliveries SET attempt=1 WHERE post_id=? AND status='pending'
          AND attempt=0 RETURNING status,attempt`).bind(post.id)
      : env.DB.prepare(`UPDATE bluesky_deliveries SET status='pending',attempt=attempt+1,updated_at=?,error=NULL
      WHERE post_id=? AND status='failed' AND attempt=? AND EXISTS(SELECT 1 FROM bluesky_accounts WHERE site_id=? AND enabled=1)
      RETURNING status,attempt`).bind(now, post.id, retryAttempt, post.siteId);
  const row = await result.first<{ status: string; attempt: number }>();
  if (row?.status !== "pending") return false;
  const params = { postId: post.id, attempt: row.attempt };
  try {
    assertSafeDeployWebhookUrl(post.canonicalUrl);
  } catch {
    await finish(
      env.DB,
      params,
      "Bluesky requires a public HTTPS permalink. Check the public URL in Edit Site.",
    );
    return true;
  }
  try {
    await env.BLUESKY.create({ id: `${post.id}-${row.attempt}`, params });
  } catch {
    await finish(env.DB, params, "Could not start the permalink checks.");
  }
  return true;
}

async function reachable(permalink: string) {
  const signal = AbortSignal.timeout(8000);
  let url = assertSafeDeployWebhookUrl(permalink);
  for (let i = 0; i < 4; i++) {
    const response = await fetch(url, { redirect: "manual", signal, cache: "no-store" });
    await response.body?.cancel();
    if (response.ok) return true;
    const location = response.headers.get("location");
    if (!location || response.status < 300 || response.status >= 400) return false;
    const next = assertSafeDeployWebhookUrl(new URL(location, url).href);
    if (next.pathname.replace(/\/$/, "") !== url.pathname.replace(/\/$/, "")) return false;
    url = next;
  }
  return false;
}

export async function checkPost(env: Bindings, job: Job, last: boolean) {
  const state = await delivery(env.DB, job.postId);
  if (state?.status !== "pending" || state.attempt !== job.attempt) return true;
  const deadline = Date.parse(state.updated_at) + windowMs;
  if (Date.now() >= deadline) {
    await finish(env.DB, job, timeoutMessage);
    return true;
  }
  const posts = new D1PostRepository(env.DB);
  const post = await posts.findById(job.postId);
  if (!post || post.deletedAt || post.status !== "published") {
    await finish(env.DB, job, "Post is no longer published.");
    return true;
  }
  if (!(await reachable(post.canonicalUrl).catch(() => false))) {
    if (last) await finish(env.DB, job, timeoutMessage);
    return last;
  }
  // Claim before any Bluesky requests, including image uploads.
  const claimed = await env.DB.prepare(`UPDATE bluesky_deliveries SET status='sending',updated_at=?
    WHERE post_id=? AND attempt=? AND status='pending' AND EXISTS(
      SELECT 1 FROM posts WHERE id=post_id AND status='published' AND deleted_at IS NULL)`)
    .bind(new Date().toISOString(), job.postId, job.attempt)
    .run();
  if (!claimed.meta.changes) {
    await env.DB.prepare(`UPDATE bluesky_deliveries SET status='failed',updated_at=?,error='Post is no longer published.'
      WHERE post_id=? AND attempt=? AND status='pending'`)
      .bind(new Date().toISOString(), job.postId, job.attempt)
      .run();
    return true;
  }
  try {
    const current = await posts.findById(job.postId);
    if (!current || current.deletedAt || current.status !== "published")
      throw new DeliveryError("Post is no longer published.");
    if (Date.now() >= deadline) throw new DeliveryError(timeoutMessage);
    const session = await activeSession(env, current.siteId).catch(() => {
      throw new DeliveryError("Bluesky sign-in failed. Check the app password in Edit Site.");
    });
    if (!session) throw new DeliveryError("Bluesky sharing is disabled.");
    const existing =
      job.attempt > 1 ? await confirmedPost(current, session, state.write_did) : null;
    const url =
      existing ??
      (await publish(current, session, env.IMAGES, async () => {
        if (Date.now() >= deadline) throw new DeliveryError(timeoutMessage);
        const allowed = await env.DB.prepare(`UPDATE bluesky_deliveries SET write_did=?
        WHERE post_id=? AND attempt=? AND status='sending' AND EXISTS (
          SELECT 1 FROM posts p JOIN bluesky_accounts a ON a.site_id=p.site_id
          WHERE p.id=bluesky_deliveries.post_id AND p.status='published' AND p.deleted_at IS NULL
            AND p.updated_at=? AND a.enabled=1 AND a.did=? AND a.revision=?)`)
          .bind(
            session.did,
            current.id,
            job.attempt,
            current.updatedAt,
            session.did,
            session.revision,
          )
          .run();
        if (!allowed.meta.changes)
          throw new DeliveryError(
            "The post or Bluesky settings changed before sharing. Review them before retrying.",
          );
        if (Date.now() >= deadline) throw new DeliveryError(timeoutMessage);
      }));
    await finish(env.DB, job, null, url);
  } catch (error) {
    await finish(
      env.DB,
      job,
      error instanceof DeliveryError
        ? error.message
        : "Could not confirm delivery. Check Bluesky before retrying.",
    );
  }
  return true;
}

export class BlueskyWorkflow extends WorkflowEntrypoint<Bindings, Job> {
  async run(event: WorkflowEvent<Job>, step: WorkflowStep) {
    const start = event.timestamp.getTime();
    const interval = 30_000;
    const count = 30;
    try {
      for (let i = 1; i <= count; i++) {
        await step.sleepUntil(`wait-${i}`, start + i * interval);
        const done = await step.do(`check-${i}`, { retries: { limit: 0, delay: 0 } }, async () => {
          return checkPost(this.env, event.payload, i === count);
        });
        if (done) break;
      }
    } catch {
      await step.do("record failure", () => finish(this.env.DB, event.payload, interrupted));
    }
  }
}
