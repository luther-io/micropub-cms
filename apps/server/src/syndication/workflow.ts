import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Bindings } from "../env";
import {
  type Job,
  startWait,
  expireWaits,
  failWait,
  probe,
  publication,
  windowMs,
  timeoutMessage,
} from "./publication";
import { D1PostRepository } from "../posts/post-repo";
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
export const schedule = startWait;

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

const interrupted = "Syndication interrupted. Check Bluesky before retrying.";

// A crash can occur before Workflow creation or after claiming a send. Only
// expose a manual retry; never infer that an interrupted write was rejected.
export async function expireDeliveries(db: D1Database, now = Date.now()) {
  await expireWaits(db, now);
  await db
    .prepare(`UPDATE bluesky_deliveries SET status='failed',updated_at=?,error=?
    WHERE (status='sending' OR (status='pending' AND EXISTS(SELECT 1 FROM publication_waits w
      WHERE w.post_id=bluesky_deliveries.post_id AND w.status='ready' AND w.updated_at<=?)))
      AND updated_at<=?`)
    .bind(
      new Date(now).toISOString(),
      interrupted,
      new Date(now - 300000).toISOString(),
      new Date(now - 300000).toISOString(),
    )
    .run();
}

export async function checkPost(env: Bindings, job: Job, last: boolean) {
  return probe(env, job, last, sendReady);
}

export async function sendReady(env: Bindings, job: Job) {
  const state = await delivery(env.DB, job.postId);
  if (state?.status !== "pending" || state.attempt !== job.attempt) return;
  const posts = new D1PostRepository(env.DB);
  // Claim before any Bluesky requests, including image uploads.
  const claimed = await env.DB.prepare(`UPDATE bluesky_deliveries SET status='sending',updated_at=?
    WHERE post_id=? AND attempt=? AND status='pending' AND EXISTS(
      SELECT 1 FROM posts WHERE id=post_id AND status='published' AND deleted_at IS NULL)`)
    .bind(new Date(Date.now()).toISOString(), job.postId, job.attempt)
    .run();
  if (!claimed.meta.changes) {
    await env.DB.prepare(`UPDATE bluesky_deliveries SET status='failed',updated_at=?,error='Post is no longer published.'
      WHERE post_id=? AND attempt=? AND status='pending'`)
      .bind(new Date().toISOString(), job.postId, job.attempt)
      .run();
    return;
  }
  try {
    const current = await posts.findById(job.postId);
    if (!current || current.deletedAt || current.status !== "published")
      throw new DeliveryError("Post is no longer published.");
    const session = await activeSession(env, current.siteId).catch(() => {
      throw new DeliveryError("Bluesky sign-in failed. Check the app password in Edit Site.");
    });
    if (!session) throw new DeliveryError("Bluesky sharing is disabled.");
    const existing =
      job.attempt > 1 ? await confirmedPost(current, session, state.write_did) : null;
    const url =
      existing ??
      (await publish(current, session, env.IMAGES, async () => {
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
}

type Payload = Job & { manual?: boolean };
export class BlueskyWorkflow extends WorkflowEntrypoint<Bindings, Payload> {
  async run(event: WorkflowEvent<Payload>, step: WorkflowStep) {
    const interval = 30_000;
    const count = 30;
    try {
      const wait = await step.do("publication", async () =>
        publication(this.env.DB, event.payload.postId),
      );
      if (!wait || wait.status !== "waiting" || wait.attempt !== event.payload.attempt) return;
      const start = Date.parse(wait.started_at);
      if (wait.source) {
        if (
          event.payload.manual &&
          (await step.do("manual check", { retries: { limit: 0, delay: 0 } }, () =>
            probe(this.env, event.payload, false, sendReady, wait.source, true),
          ))
        )
          return;
        await step.sleepUntil("notification deadline", start + windowMs);
        await step.do("expire wait", () => failWait(this.env.DB, event.payload, timeoutMessage));
        return;
      }
      for (let i = 1; i <= count; i++) {
        // Leave one second of scheduler headroom for the final probe.
        await step.sleepUntil(`wait-${i}`, start + i * interval - (i === count ? 1000 : 0));
        const done = await step.do(`check-${i}`, { retries: { limit: 0, delay: 0 } }, async () => {
          return checkPost(this.env, event.payload, i === count);
        });
        if (done) break;
      }
    } catch {
      await step.do("record failure", () => failWait(this.env.DB, event.payload, interrupted));
    }
  }
}
