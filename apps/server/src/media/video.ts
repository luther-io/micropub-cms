import { createHash } from "node:crypto";
import type { WorkflowStep } from "cloudflare:workers";
import { randomHex } from "../crypto";
import { HttpDeployHookNotifier, type DeployHookNotifier } from "../deploy/deploy-hook";
import type { Bindings } from "../env";
import { D1PostRepository } from "../posts/post-repo";
import { D1SiteRepository } from "../sites/site-repo";
import { startWait } from "../publication/publication";
import {
  CloudflareImageProcessor,
  DEFAULT_DISPLAY_VARIANT_TIER,
  TIER_MAX_WIDTHS,
  type ImageProcessor,
} from "./image-processor";
import { lookupAndSaveLocation } from "./location";
import {
  buildVariantMediaKey,
  expectedVariantTiers,
  MediaError,
  sanitizeMediaName,
  yearMonthPrefix,
} from "./media-service";
import {
  D1MediaRepository,
  type MediaAssetRecord,
  type MediaRepository,
  type MediaVariantsRecord,
  type MediaVideo,
} from "./media-repo";
import { R2MediaStore, type MediaStore } from "./media-store";
import { convertVideo, InvalidVideoError } from "./video-converter";

/** Cloudflare Free and Pro zones reject request bodies over 100 MB. */
export const MAX_VIDEO_BYTES = 90 * 1024 * 1024;

const VIDEO_TYPE_EXTENSIONS = { "video/mp4": "mp4", "video/quicktime": "mov" } as const;
export type VideoContentType = keyof typeof VIDEO_TYPE_EXTENSIONS;

// Images and audio also use this container. Cameras write many video brands, so the converter
// decides on the rest.
const OTHER_BRANDS = /^(?:avi[fso]|he[iv][cmsx]|m[is]f1|miaf|jpeg|crx |M4[ABP] )$/;

/** Identify an MP4 or MOV from its first bytes, ignoring the client-declared type. */
export function detectVideoContentType(head: Uint8Array): VideoContentType | null {
  const text = String.fromCharCode(...head.subarray(4, 12));
  if (!text.startsWith("ftyp")) return null;
  const brand = text.slice(4);
  if (brand === "qt  ") return "video/quicktime";
  return OTHER_BRANDS.test(brand) ? null : "video/mp4";
}

export interface StagedVideo {
  key: string;
  sha256: string;
  size: number;
  filename: string;
  contentType: VideoContentType;
}

/** Stream an original into private storage. The caller must create its asset or delete it. */
export async function stageVideo(
  originalsStore: MediaStore,
  siteId: string | null,
  filename: string,
  contentType: VideoContentType,
  chunks: AsyncIterable<Uint8Array>,
): Promise<StagedVideo> {
  const extension = VIDEO_TYPE_EXTENSIONS[contentType];
  // The hash is unknown until the upload ends, so the key can't include it.
  const prefix = siteId ? `originals/${siteId}` : "pending";
  const key = `${prefix}/${yearMonthPrefix(new Date())}/${randomHex(12)}-${sanitizeMediaName(filename)}.${extension}`;
  const hash = createHash("sha256");
  let size = 0;
  async function* measured() {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > MAX_VIDEO_BYTES)
        throw new MediaError(413, "invalid_request", "Video exceeds the 90 MB upload limit");
      hash.update(chunk);
      yield chunk;
    }
  }
  await originalsStore.putStream(key, measured(), contentType);
  return { key, sha256: hash.digest("hex"), size, filename, contentType };
}

/** Save a staged video and start converting it. The same file always returns its first asset. */
export async function createVideoAsset(deps: {
  env: Bindings;
  mediaRepo: MediaRepository;
  originalsStore: MediaStore;
  siteId: string;
  staged: StagedVideo;
}): Promise<MediaAssetRecord> {
  const { env, mediaRepo, originalsStore, siteId, staged } = deps;
  const { sha256, filename } = staged;
  const reuse = async (existing: MediaAssetRecord) => {
    // The route always cleans up temporary copies in its finally block.
    if (!staged.key.startsWith("pending/")) await originalsStore.delete(staged.key);
    // Uploading a failed video again is another way to retry it.
    if (existing.video?.status === "failed")
      await retryConversion(env, siteId, existing.id, existing.video.attempt);
    return existing;
  };
  const existing = await mediaRepo.findBySha256(siteId, sha256);
  if (existing) return reuse(existing);

  // A multipart destination may come after the video. Copy only a new, authorized
  // upload into its Site's directory, streaming from private storage.
  const originalR2Key = staged.key.replace(/^pending\//, `originals/${siteId}/`);
  if (originalR2Key !== staged.key) {
    const pending = await originalsStore.get(staged.key);
    if (!pending) throw new MediaError(502, "server_error", "Video upload unavailable");
    await originalsStore.putStream(originalR2Key, pending.body, staged.contentType);
  }

  const uploadedAt = new Date();
  const name = sanitizeMediaName(filename);
  const r2Key = `${siteId}/${yearMonthPrefix(uploadedAt)}/${sha256.slice(0, 12)}-${name}-${randomHex(4)}.mp4`;
  let asset: MediaAssetRecord;
  try {
    asset = await mediaRepo.create({
      siteId,
      sha256,
      r2Key,
      filename: filename || `${name}.mp4`,
      contentType: "video/mp4",
      sizeBytes: staged.size,
      createdAt: uploadedAt.toISOString(),
      originalR2Key,
      originalContentType: staged.contentType,
      originalSizeBytes: staged.size,
      video: true,
    });
  } catch (error) {
    // Another upload of the same file may have won, or this row was saved but the reply was lost.
    // Without a row, keep the original: the row may still appear.
    const saved = await mediaRepo.findBySha256(siteId, sha256);
    if (!saved) throw error;
    if (saved.originalR2Key !== originalR2Key) {
      if (originalR2Key !== staged.key) await originalsStore.delete(originalR2Key);
      return reuse(saved);
    }
    asset = saved;
  }
  await startConversion(env, asset.id, 1);
  return asset;
}

export interface VideoJob {
  videoId: string;
  videoAttempt: number;
}

async function startConversion(env: Bindings, id: string, attempt: number) {
  const job: VideoJob = { videoId: id, videoAttempt: attempt };
  try {
    await env.BLUESKY.create({ id: `video-${id}-${attempt}`, params: job });
  } catch {
    await failConversion(env.DB, job, "Could not start the conversion.");
  }
}

async function failConversion(db: D1Database, job: VideoJob, error: string) {
  await db
    .prepare(`UPDATE media_assets SET video_status='failed', video_error=?, video_updated_at=?
      WHERE id=? AND video_attempt=? AND video_status='processing'`)
    .bind(error, new Date().toISOString(), job.videoId, job.videoAttempt)
    .run();
}

export async function retryConversion(
  env: Bindings,
  siteId: string,
  id: string,
  attempt: number,
): Promise<boolean> {
  if (!env.VIDEO_CONVERTER) return false;
  const claimed = await env.DB.prepare(`UPDATE media_assets
      SET video_status='processing', video_error=NULL, video_attempt=video_attempt+1, video_updated_at=?
      WHERE site_id=? AND id=? AND video_attempt=? AND video_status='failed'`)
    .bind(new Date().toISOString(), siteId, id, attempt)
    .run();
  if (!claimed.meta.changes) return false;
  await startConversion(env, id, attempt + 1);
  return true;
}

/** Longer than every attempt of one Workflow together, so only an abandoned conversion expires. */
const abandonedMs = 4 * 60 * 60_000;

export async function expireConversions(db: D1Database, now = Date.now()) {
  await db
    .prepare(`UPDATE media_assets SET video_status='failed', video_updated_at=?,
      video_error='Conversion was interrupted.'
      WHERE video_status='processing' AND video_updated_at<?`)
    .bind(new Date(now).toISOString(), new Date(now - abandonedMs).toISOString())
    .run();
}

/** Whether a post uses an uploaded video that isn't ready to play. */
export async function hasUnfinishedVideo(db: D1Database, postId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM post_videos WHERE post_id=? AND status!='ready' LIMIT 1")
    .bind(postId)
    .first();
  return row !== null;
}

export interface PostVideoState {
  url: string;
  id: string;
  status: MediaVideo["status"];
  error: string | null;
  attempt: number;
}

/** The conversion state of each uploaded video a post uses. */
export async function postVideoStates(db: D1Database, postId: string): Promise<PostVideoState[]> {
  const { results } = await db
    .prepare(`SELECT json_extract(v.value, '$.value') AS url, a.id, a.video_status AS status,
      a.video_error AS error, a.video_attempt AS attempt
      FROM post_videos pv JOIN posts p ON p.id = pv.post_id JOIN media_assets a ON a.id = pv.asset_id
      JOIN json_each(p.videos_json) v
        ON substr(json_extract(v.value, '$.value'), -length(a.r2_key)) = a.r2_key
      WHERE pv.post_id = ?`)
    .bind(postId)
    .all<PostVideoState>();
  return results;
}

/** Whether a URL is one of the Site's uploaded videos. */
export async function isSiteVideo(db: D1Database, siteId: string, url: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 FROM media_assets WHERE site_id=? AND video_status IS NOT NULL
      AND substr(?, -length(r2_key)) = r2_key LIMIT 1`)
    .bind(siteId, url)
    .first();
  return row !== null;
}

/** Convert and store one video. Returns false if this job is no longer the current attempt. */
export async function processVideo(
  env: Bindings,
  job: VideoJob,
  images: ImageProcessor = new CloudflareImageProcessor(env.IMAGES),
): Promise<boolean> {
  const asset = await new D1MediaRepository(env.DB).findById(job.videoId);
  if (!asset?.video || asset.video.attempt !== job.videoAttempt) return false;
  // A step can run again after its result was lost.
  if (asset.video.status !== "processing") return asset.video.status === "ready";
  if (!env.VIDEO_CONVERTER) throw new Error("Video conversion is turned off");

  const mediaStore = new R2MediaStore(env.MEDIA);
  const converted = await convertVideo(
    env.VIDEO_CONVERTER,
    `${asset.id}-${job.videoAttempt}`,
    async () => {
      const original = await new R2MediaStore(env.MEDIA_ORIGINALS).get(asset.originalR2Key!);
      if (!original) throw new InvalidVideoError("The original video is missing.");
      return original.body;
    },
  );
  const variants: MediaVariantsRecord = {};
  try {
    await mediaStore.putStream(asset.r2Key, await converted.mp4(), "video/mp4");
    const poster = await converted.poster();
    const attemptId = randomHex(4);
    const posters = await Promise.allSettled(
      expectedVariantTiers(converted.width).map(async (tier) => {
        const image = await images
          .toWebpVariant(poster, { maxWidth: TIER_MAX_WIDTHS[tier] })
          .catch((error) => {
            if (tier === DEFAULT_DISPLAY_VARIANT_TIER) throw error;
          });
        if (!image) return;
        const r2Key = buildVariantMediaKey({
          siteId: asset.siteId,
          sha256: asset.sha256,
          attemptId,
          filename: asset.filename,
          tier,
          uploadedAt: new Date(asset.createdAt),
        });
        await mediaStore.put(r2Key, image.bytes, "image/webp");
        variants[tier] = {
          r2Key,
          width: image.width,
          height: image.height,
          sizeBytes: image.bytes.length,
        };
      }),
    );
    const failed = posters.find((result) => result.status === "rejected");
    if (failed) {
      // The next attempt uses new names, so nothing would ever find these again.
      await Promise.allSettled(
        Object.values(variants).map(({ r2Key }) => mediaStore.delete(r2Key)),
      );
      throw failed.reason;
    }
  } finally {
    await converted.close();
  }

  const key = env.MAPS_CO_GEOCODE_KEY?.trim();
  // Look the place up here: a Workflow stores step results, and coordinates must not be stored.
  if (key && converted.gps) {
    const { gps } = converted;
    for (let attempt = 1; ; attempt++) {
      const result = await lookupAndSaveLocation(env.DB, key, asset.siteId, asset.id, gps);
      // Location backfills can't read videos, so wait out a short outage or rate limit.
      if ((result !== "failed" && result !== "throttled") || attempt === 5) break;
      await new Promise((resolve) => setTimeout(resolve, 20_000));
    }
  }

  const now = new Date().toISOString();
  const [saved] = await env.DB.batch([
    env.DB.prepare(`UPDATE media_assets SET video_status='ready', video_error=NULL,
      video_updated_at=?, size_bytes=?, width=?, height=?, duration_seconds=?, variants_json=?
      WHERE id=? AND video_attempt=? AND video_status='processing'`).bind(
      now,
      converted.size,
      converted.width,
      converted.height,
      converted.duration,
      JSON.stringify(variants),
      asset.id,
      job.videoAttempt,
    ),
    // Restart the sharing clock in the same write, or a held post could expire before its release.
    env.DB.prepare(`UPDATE publication_waits SET started_at=?
      WHERE status='waiting' AND attempt=0
      AND post_id IN (SELECT post_id FROM post_videos WHERE asset_id=? AND status='ready')`).bind(
      now,
      asset.id,
    ),
  ]);
  return saved!.meta.changes > 0;
}

/** Start the site build and sharing for posts that were waiting for this video. */
export async function releasePosts(
  env: Bindings,
  videoId: string,
  deployHook: DeployHookNotifier = new HttpDeployHookNotifier(),
) {
  const { results } = await env.DB.prepare(`SELECT p.id FROM posts p
      WHERE p.status='published' AND p.visibility<>'private' AND p.deleted_at IS NULL
      AND p.id IN (SELECT post_id FROM post_videos WHERE asset_id=?)
      AND NOT EXISTS (SELECT 1 FROM post_videos v WHERE v.post_id=p.id AND v.status!='ready')`)
    .bind(videoId)
    .all<{ id: string }>();
  const posts = new D1PostRepository(env.DB);
  let siteId: string | undefined;
  let postUrl: string | undefined;
  for (const { id } of results) {
    const post = await posts.findById(id);
    if (!post) continue;
    await startWait(env, post);
    siteId = post.siteId;
    postUrl = post.canonicalUrl;
  }
  const site = siteId && (await new D1SiteRepository(env.DB).findById(siteId));
  // One build publishes every released post.
  if (site && site.deployWebhookUrl)
    await deployHook.notify({
      siteId: site.id,
      siteUrl: site.siteUrl,
      deployWebhookUrl: site.deployWebhookUrl,
      event: "post.published",
      postUrl,
    });
}

/** The Workflow for one conversion attempt. */
export async function runVideoJob(env: Bindings, job: VideoJob, step: WorkflowStep) {
  let failure: string | null;
  try {
    failure = await step.do(
      "convert video",
      { retries: { limit: 3, delay: "30 seconds", backoff: "exponential" }, timeout: "50 minutes" },
      async () => {
        try {
          return (await processVideo(env, job)) ? null : "superseded";
        } catch (error) {
          if (error instanceof InvalidVideoError) return error.message;
          console.error("Video conversion failed", {
            assetId: job.videoId,
            attempt: job.videoAttempt,
            error: error instanceof Error ? error.message : "UnknownError",
          });
          throw error;
        }
      },
    );
  } catch {
    failure = "The video could not be converted. Try again.";
  }
  if (failure) {
    await step.do("record failure", () => failConversion(env.DB, job, failure));
    return;
  }
  await step.do("publish waiting posts", () => releasePosts(env, job.videoId));
}
