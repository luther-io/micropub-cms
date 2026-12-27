import type { Bindings } from "../env";
import { type Job, expireWaits, publication } from "./publication";
import type { PostRecord } from "../posts/types";
import { D1PostRepository } from "../posts/post-repo";
import { activeSession } from "./account";
import { confirmedPost, publish } from "./bluesky";
import { blueskyVideoLimits } from "./bluesky-video";
import { DeliveryError } from "./content";
import { sendThreads } from "./threads-publish";
import { keepSending, sharedVideo } from "./video";

export interface Delivery {
  story_status: "pending" | "shared" | "failed" | "unconfirmed" | null;
  story_detail: string | null;
  destination: string;
  status: "pending" | "sending" | "failed" | "published";
  updated_at: string;
  error: string | null;
  url: string | null;
  attempt: number;
  write_did: string | null;
}
type SendJob = Job & { destination: string };
type Adapter = (env: Bindings, current: PostRecord, state: Delivery) => Promise<string>;
export const adapters: ReadonlyMap<string, Adapter> = new Map([
  ["bluesky", sendBluesky],
  ["threads", sendThreads],
]);

export type DeliverySummary = Pick<Delivery, "destination" | "status" | "url" | "story_status"> & {
  publication: "waiting" | "ready" | "failed";
};

export async function deliverySummaries(db: D1Database, postIds: string[]) {
  const summaries = new Map<string, DeliverySummary[]>();
  if (!postIds.length) return summaries;
  const { results } = await db
    .prepare(`
    SELECT d.post_id, d.destination, d.status, d.url, w.status AS publication, t.story_status
    FROM destination_deliveries d JOIN publication_waits w ON w.post_id=d.post_id
    LEFT JOIN threads_writes t ON t.post_id=d.post_id AND d.destination='threads'
    WHERE d.post_id IN (SELECT value FROM json_each(?)) AND w.status!='skipped'
    ORDER BY d.post_id, d.destination`)
    .bind(JSON.stringify(postIds))
    .all<DeliverySummary & { post_id: string }>();
  for (const row of results) {
    const group = summaries.get(row.post_id);
    if (group) group.push(row);
    else summaries.set(row.post_id, [row]);
  }
  return summaries;
}

export async function deliveries(db: D1Database, postId: string) {
  return (
    await db
      .prepare(`SELECT d.*,t.story_status,t.story_detail FROM destination_deliveries d
        LEFT JOIN threads_writes t ON t.post_id=d.post_id AND d.destination='threads'
        WHERE d.post_id=? ORDER BY d.destination`)
      .bind(postId)
      .all<Delivery>()
  ).results;
}

async function finish(
  db: D1Database,
  job: SendJob,
  error: string | null,
  url: string | null = null,
) {
  await db
    .prepare(`UPDATE destination_deliveries SET status=?,updated_at=?,error=?,url=?
    WHERE post_id=? AND attempt=? AND destination=? AND status='sending'`)
    .bind(
      url ? "published" : "failed",
      new Date().toISOString(),
      error,
      url,
      job.postId,
      job.attempt,
      job.destination,
    )
    .run();
}

const interrupted = "Syndication interrupted. Check the destination before retrying.";

// A crash can occur before Workflow creation or after claiming a send. Only
// expose a manual retry; never infer that an interrupted write was rejected.
export async function expireDeliveries(db: D1Database, now = Date.now()) {
  await expireWaits(db, now);
  await db
    .prepare(`UPDATE destination_deliveries SET status='failed',updated_at=?,error=?
    WHERE (status='sending' OR (status='pending' AND EXISTS(SELECT 1 FROM publication_waits w
      WHERE w.post_id=destination_deliveries.post_id AND w.status='ready' AND w.updated_at<=?)))
      AND updated_at<=?`)
    .bind(
      new Date(now).toISOString(),
      interrupted,
      new Date(now - 300000).toISOString(),
      new Date(now - 300000).toISOString(),
    )
    .run();
}

export async function retryDelivery(
  env: Bindings,
  post: PostRecord,
  destination: string,
  attempt: number,
  registry = adapters,
) {
  if (!registry.has(destination) || post.deletedAt || post.status !== "published") return false;
  const result =
    await env.DB.prepare(`UPDATE destination_deliveries SET status='pending',attempt=attempt+1,error=NULL,updated_at=?
    WHERE post_id=? AND destination=? AND attempt=? AND status='failed'
    AND EXISTS(SELECT 1 FROM publication_waits WHERE post_id=? AND status='ready')
    AND EXISTS(SELECT 1 FROM site_destinations WHERE site_id=? AND destination=?)`)
      .bind(
        new Date().toISOString(),
        post.id,
        destination,
        attempt,
        post.id,
        post.siteId,
        destination,
      )
      .run();
  if (!result.meta.changes) return false;
  const params = { postId: post.id, destination, attempt: attempt + 1 };
  try {
    await env.BLUESKY.create({ id: `${post.id}-${destination}-${params.attempt}`, params });
  } catch {
    await env.DB.prepare(`UPDATE destination_deliveries SET status='failed',error='Could not schedule delivery.'
      WHERE post_id=? AND destination=? AND attempt=? AND status='pending'`)
      .bind(post.id, destination, params.attempt)
      .run();
  }
  return true;
}

export async function sendReady(env: Bindings, job: Job, registry = adapters) {
  const wait = await publication(env.DB, job.postId);
  if (wait?.status !== "ready" || wait.attempt !== job.attempt) return;
  const rows = await deliveries(env.DB, job.postId);
  const outcomes = await Promise.allSettled(
    rows
      .filter((row) => row.status === "pending" && row.attempt === 1)
      .map((row) =>
        sendOne(
          env,
          { postId: job.postId, destination: row.destination, attempt: row.attempt },
          registry,
        ),
      ),
  );
  for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
}

export async function sendOne(env: Bindings, job: SendJob, registry = adapters) {
  const state =
    await env.DB.prepare(`UPDATE destination_deliveries SET status='sending',updated_at=?
    WHERE post_id=? AND attempt=? AND destination=? AND status='pending'
    AND EXISTS(SELECT 1 FROM publication_waits w WHERE w.post_id=destination_deliveries.post_id AND w.status='ready')
    RETURNING *`)
      .bind(new Date(Date.now()).toISOString(), job.postId, job.attempt, job.destination)
      .first<Delivery>();
  if (!state) return;
  try {
    const current = await new D1PostRepository(env.DB).findById(job.postId);
    if (!current || current.deletedAt || current.status !== "published")
      throw new DeliveryError("Post is no longer published.");
    const adapter = registry.get(job.destination);
    if (
      !adapter ||
      !(await env.DB.prepare("SELECT 1 FROM site_destinations WHERE site_id=? AND destination=?")
        .bind(current.siteId, job.destination)
        .first())
    )
      throw new DeliveryError("Sharing is disabled for this destination.");
    const url = await adapter(env, current, state);
    await finish(env.DB, job, null, url);
  } catch (error) {
    const message =
      error instanceof DeliveryError
        ? error.message
        : "Could not confirm delivery. Check the destination before retrying.";
    // Retrying clears the stored error, so keep each attempt in Worker logs.
    // Log only our own wording: unexpected errors can contain provider responses.
    console.error("Syndication failed", {
      postId: job.postId,
      destination: job.destination,
      attempt: job.attempt,
      error: message,
      ...(error instanceof DeliveryError
        ? {}
        : { type: error instanceof Error ? error.name : "unknown" }),
    });
    await finish(env.DB, job, message);
  }
}

async function sendBluesky(env: Bindings, current: PostRecord, state: Delivery) {
  const session = await activeSession(env, current.siteId).catch(() => {
    throw new DeliveryError("Bluesky sign-in failed. Check the app password in Edit Site.");
  });
  if (!session) throw new DeliveryError("Bluesky sharing is disabled.");
  const existing = state.write_did ? await confirmedPost(current, session, state.write_did) : null;
  if (existing) return existing;
  const file = await sharedVideo(env, current, blueskyVideoLimits);
  const video = file && {
    file,
    media: env.MEDIA,
    keepSending: () => keepSending(env.DB, current.id, "bluesky", state.attempt),
  };
  return publish(current, session, env.IMAGES, video, async () => {
    const allowed = await env.DB.prepare(`UPDATE destination_deliveries SET write_did=?
        WHERE post_id=? AND attempt=? AND destination='bluesky' AND status='sending' AND EXISTS (
          SELECT 1 FROM posts p JOIN bluesky_accounts a ON a.site_id=p.site_id
          WHERE p.id=destination_deliveries.post_id AND p.status='published' AND p.deleted_at IS NULL
            AND p.updated_at=? AND a.enabled=1 AND a.did=? AND a.revision=?)`)
      .bind(
        session.did,
        current.id,
        state.attempt,
        current.updatedAt,
        session.did,
        session.revision,
      )
      .run();
    if (!allowed.meta.changes)
      throw new DeliveryError(
        "The post or Bluesky settings changed before sharing. Review them before retrying.",
      );
  });
}
