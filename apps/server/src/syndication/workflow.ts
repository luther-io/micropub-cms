import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Bindings } from "../env";
import { assertSafeDeployWebhookUrl } from "../http-url";
import { D1PostRepository } from "../posts/post-repo";
import type { PostRecord } from "../posts/types";
import { activeSession } from "./account";
import { DeliveryError, publish } from "./bluesky";

export interface Delivery {
  status: "pending" | "sending" | "failed" | "published";
  updated_at: string;
  error: string | null;
  url: string | null;
  attempt: number;
}
type Job = { postId: string; attempt: number };

export function delivery(db: D1Database, postId: string) {
  return db
    .prepare(
      "SELECT status,updated_at,error,url,attempt FROM bluesky_deliveries WHERE post_id=? AND status!='skipped'",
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

export async function schedule(env: Bindings, post: PostRecord, retryAttempt?: number) {
  if (post.deletedAt || post.status !== "published") return false;
  const now = new Date().toISOString();
  // The first publication consumes eligibility even when sharing is off. Only a
  // failed attempt can be reopened, and only by the form for that attempt.
  const result =
    retryAttempt === undefined
      ? env.DB.prepare(`INSERT INTO bluesky_deliveries(post_id,status,updated_at)
      VALUES (?,CASE WHEN EXISTS(SELECT 1 FROM bluesky_accounts WHERE site_id=? AND enabled=1)
      THEN 'pending' ELSE 'skipped' END,?) ON CONFLICT(post_id) DO NOTHING RETURNING status,attempt`).bind(
          post.id,
          post.siteId,
          now,
        )
      : env.DB.prepare(`UPDATE bluesky_deliveries SET status='pending',attempt=attempt+1,updated_at=?,error=NULL
      WHERE post_id=? AND status='failed' AND attempt=? AND EXISTS(SELECT 1 FROM bluesky_accounts WHERE site_id=? AND enabled=1)
      RETURNING status,attempt`).bind(now, post.id, retryAttempt, post.siteId);
  const row = await result.first<{ status: string; attempt: number }>();
  if (row?.status !== "pending") return false;
  const params = { postId: post.id, attempt: row.attempt };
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
  const post = await new D1PostRepository(env.DB).findById(job.postId);
  if (!post || post.deletedAt || post.status !== "published") {
    await finish(env.DB, job, "Post is no longer published.");
    return true;
  }
  if (!(await reachable(post.canonicalUrl).catch(() => false))) {
    if (last) await finish(env.DB, job, "Public permalink was unavailable after 15 minutes.");
    return last;
  }
  // Claim before any Bluesky requests, including image uploads.
  const claimed = await env.DB.prepare(`UPDATE bluesky_deliveries SET status='sending',updated_at=?
    WHERE post_id=? AND attempt=? AND status='pending'`)
    .bind(new Date().toISOString(), job.postId, job.attempt)
    .run();
  if (!claimed.meta.changes) return true;
  try {
    const session = await activeSession(env, post.siteId).catch(() => {
      throw new DeliveryError("Bluesky sign-in failed. Check the app password in Edit Site.");
    });
    if (!session) throw new DeliveryError("Bluesky sharing is disabled.");
    const url = await publish(post, session, env.IMAGES);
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
          return checkPost(
            this.env,
            event.payload,
            i === count || Date.now() >= start + count * interval,
          );
        });
        if (done) break;
      }
    } catch {
      await step.do("record failure", () =>
        finish(
          this.env.DB,
          event.payload,
          "Syndication interrupted. Check Bluesky before retrying.",
        ),
      );
    }
  }
}
