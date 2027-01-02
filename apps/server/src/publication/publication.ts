import type { Bindings } from "../env";
import { matchesPost } from "../ferryman/content";
import { deliver, sharing } from "../ferryman/delivery";
import { assertSafeDeployWebhookUrl } from "../http-url";
import { D1PostRepository } from "../posts/post-repo";
import { isOnSite, type PostRecord } from "../posts/types";

export type Job = { postId: string; attempt: number };
export type Deployment = { source: string; id: string; startedAt: number };
export const windowMs = 15 * 60_000;
export const timeoutMessage = "Public permalink was unavailable after 15 minutes.";
export interface Publication {
  status: "waiting" | "ready" | "failed";
  attempt: number;
  started_at: string;
  updated_at: string;
  source: string | null;
  error: string | null;
}

export function publication(db: D1Database, postId: string) {
  return db
    .prepare("SELECT * FROM publication_waits WHERE post_id=? AND status!='skipped'")
    .bind(postId)
    .first<Publication>();
}

// A post's wait starts once its uploaded videos can play.
const videoUnfinished = `EXISTS(SELECT 1 FROM post_videos v
  WHERE v.post_id=publication_waits.post_id AND v.status!='ready')`;

export async function failWait(db: D1Database, job: Job, error: string) {
  await db
    .prepare(`UPDATE publication_waits SET status='failed',error=?,updated_at=?
    WHERE post_id=? AND attempt=? AND status='waiting'`)
    .bind(error, new Date().toISOString(), job.postId, job.attempt)
    .run();
}

export async function expireWaits(db: D1Database, now: number) {
  const stamp = new Date(now).toISOString();
  // Allow an in-flight final probe its bounded eight seconds before orphan cleanup.
  await db.batch([
    db
      .prepare(`UPDATE publication_waits SET status='failed',updated_at=?,error=CASE
      WHEN attempt=0 THEN 'Permalink checks did not start.' ELSE ? END
      WHERE status='waiting' AND started_at<? AND NOT (attempt=0 AND ${videoUnfinished})`)
      .bind(stamp, timeoutMessage, new Date(now - windowMs - 8000).toISOString()),
    db
      .prepare("DELETE FROM publication_events WHERE received_at<?")
      .bind(new Date(now - 86400000).toISOString()),
  ]);
}

export async function startWait(env: Bindings, post: PostRecord, retryAttempt?: number) {
  if (post.deletedAt || !isOnSite(post)) return false;
  const now = new Date().toISOString();
  const held = new Date(Date.now() - 60_000).toISOString();
  const statement =
    retryAttempt === undefined
      ? // Restart the clock for a post that was held for its video.
        env.DB.prepare(`UPDATE publication_waits SET attempt=1,
      started_at=CASE WHEN started_at<? THEN ? ELSE started_at END WHERE post_id=? AND status='waiting'
      AND attempt=0 AND NOT ${videoUnfinished} RETURNING attempt`).bind(held, now, post.id)
      : env.DB.prepare(`UPDATE publication_waits SET status='waiting',attempt=attempt+1,started_at=?,updated_at=?,
      source=(SELECT source FROM publication_sources WHERE site_id=?),last_event_at=NULL,error=NULL
      WHERE post_id=? AND status='failed' AND attempt=? AND (EXISTS(SELECT 1 FROM site_destinations WHERE site_id=?)
        OR post_id IN (SELECT post_id FROM ferryman_active))
      AND NOT ${videoUnfinished} RETURNING attempt`).bind(
          now,
          now,
          post.siteId,
          post.id,
          retryAttempt,
          post.siteId,
        );
  const row = await statement.first<{ attempt: number }>();
  if (!row) return false;
  const job = { postId: post.id, attempt: row.attempt };
  try {
    assertSafeDeployWebhookUrl(post.canonicalUrl);
  } catch {
    await failWait(
      env.DB,
      job,
      "Sharing requires a public HTTPS permalink. Check the public URL in Edit Site.",
    );
    return true;
  }
  try {
    // Keep the original binding and instance IDs for already deployed Workers.
    await env.BLUESKY.create({
      id: `${post.id}-${row.attempt}`,
      params: { ...job, manual: retryAttempt !== undefined },
    });
  } catch {
    await failWait(env.DB, job, "Could not start the permalink checks.");
  }
  return true;
}

function pagePath(url: URL) {
  return url.pathname
    .replace(/\/$/, "")
    .replace(/\/index\.html?$/i, "")
    .replace(/\.html?$/i, "");
}

export async function reachable(permalink: string, post?: PostRecord) {
  const signal = AbortSignal.timeout(8000);
  let url = assertSafeDeployWebhookUrl(permalink);
  const expected = pagePath(url);
  for (let i = 0; i < 4; i++) {
    const response = await fetch(url, {
      redirect: "manual",
      signal,
      cache: "no-store",
      headers: { "User-Agent": "Micropub-CMS/1.0", Accept: "text/html" },
    });
    if (response.ok && post) return matchesPost(response, post);
    await response.body?.cancel();
    if (response.ok) return true;
    if (response.status === 403) return "blocked" as const;
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return false;
    const next = assertSafeDeployWebhookUrl(new URL(location, url).href);
    if (!expected || pagePath(next) !== expected) return false;
    url = next;
  }
  return false;
}

export async function probe(
  env: Bindings,
  job: Job,
  last: boolean,
  source: string | null = null,
  manual = false,
) {
  const state = await publication(env.DB, job.postId);
  if (
    state?.status !== "waiting" ||
    state.attempt !== job.attempt ||
    (!manual && state.source !== source)
  )
    return true;
  const post = await new D1PostRepository(env.DB).findById(job.postId);
  if (!post || post.deletedAt || !isOnSite(post)) {
    await failWait(env.DB, job, "Post is no longer published.");
    return true;
  }
  if (Date.now() > Date.parse(state.started_at) + windowMs) {
    await failWait(env.DB, job, timeoutMessage);
    return true;
  }
  const target = await sharing(env.DB, post.id);
  if (target && !target.active) {
    await env.DB.prepare(
      "UPDATE publication_waits SET status='skipped' WHERE post_id=? AND attempt=? AND status='waiting'",
    )
      .bind(post.id, job.attempt)
      .run();
    return true;
  }
  const result = await reachable(post.canonicalUrl, target ? post : undefined).catch(() => false);
  if (result !== true) {
    if (last)
      await failWait(
        env.DB,
        job,
        result === "blocked"
          ? "The website blocked the permalink check (HTTP 403). Check site access rules before retrying."
          : timeoutMessage,
      );
    return last;
  }
  const claim = await env.DB.prepare(`UPDATE publication_waits SET status='ready',updated_at=?
    WHERE post_id=? AND attempt=? AND status='waiting' AND EXISTS(
      SELECT 1 FROM posts WHERE id=post_id AND status='published'
        AND visibility<>'private' AND deleted_at IS NULL)`)
    .bind(new Date(Date.now()).toISOString(), job.postId, job.attempt)
    .run();
  if (!claim.meta.changes) await failWait(env.DB, job, "Post is no longer published.");
  else if (target) await deliver(env, post);
  return true;
}

// Only authenticated production adapters can supply this internal event. Use
// deployment start time, not callback arrival, to exclude newer publications.
export async function deploymentSucceeded(env: Bindings, event: Deployment) {
  const now = Date.now();
  if (
    !event.source ||
    !event.id ||
    !Number.isFinite(event.startedAt) ||
    event.startedAt > now ||
    event.startedAt < now - windowMs
  )
    return;
  const started = new Date(event.startedAt).toISOString();
  // Claim the event and its waits atomically. A failed claim can be redelivered.
  const claims = await env.DB.batch<Job>([
    env.DB.prepare(`UPDATE publication_waits SET last_event_at=? WHERE status='waiting' AND NOT ${videoUnfinished}
    AND source=? AND started_at<=? AND started_at>=? AND (last_event_at IS NULL OR last_event_at<?)
    AND NOT EXISTS(SELECT 1 FROM publication_events WHERE source=? AND event_id=?)
    AND EXISTS(SELECT 1 FROM posts p JOIN publication_sources s ON p.site_id=s.site_id
      WHERE p.id=publication_waits.post_id AND s.source=publication_waits.source)
    RETURNING post_id AS postId, attempt`).bind(
      started,
      event.source,
      started,
      new Date(now - windowMs).toISOString(),
      started,
      event.source,
      event.id,
    ),
    env.DB.prepare(`INSERT OR IGNORE INTO publication_events(source,event_id,received_at)
    VALUES(?,?,?)`).bind(event.source, event.id, new Date(now).toISOString()),
  ]);
  // One slow page must not delay the others.
  await Promise.all(
    claims[0]!.results.map(async (job) => {
      try {
        await probe(env, job, false, event.source);
      } catch (error) {
        console.error("Deployment check failed", {
          postId: job.postId,
          error: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }),
  );
}
