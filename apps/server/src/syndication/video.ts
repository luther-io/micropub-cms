import type { Bindings } from "../env";
import type { PostRecord } from "../posts/types";
import { DeliveryError } from "./content";

export interface SharedVideo {
  key: string;
  url: string;
  alt: string;
  size: number;
  width: number;
  height: number;
}

/**
 * The converted video to upload with a Video post. Returns null when only a link can be shared:
 * the video is hosted elsewhere or exceeds the destination's limits.
 */
export async function sharedVideo(
  env: Bindings,
  post: PostRecord,
  limits: { seconds: number; bytes: number },
): Promise<SharedVideo | null> {
  const video = post.type === "video" ? post.videos[0] : undefined;
  if (!video) return null;
  const asset = await env.DB.prepare(`SELECT r2_key AS key, size_bytes AS size, width, height,
      duration_seconds AS duration, video_status AS status FROM media_assets
      WHERE site_id=? AND video_status IS NOT NULL AND substr(?, -length(r2_key)) = r2_key`)
    .bind(post.siteId, video.value)
    .first<Omit<SharedVideo, "url" | "alt"> & { duration: number; status: string }>();
  if (!asset) return null;
  const { duration, status, ...file } = asset;
  // An edit can swap in a new video. Sharing a link now would lose the chance to send it.
  if (status !== "ready")
    throw new DeliveryError(
      status === "failed"
        ? "The video could not be converted. Retry its conversion first."
        : "The video is still converting. Retry when it is ready.",
    );
  if (duration > limits.seconds || file.size > limits.bytes) return null;
  return { ...file, url: video.value, alt: video.alt ?? "" };
}

/** Restart the five-minute clock that marks a send as interrupted. */
export async function keepSending(
  db: D1Database,
  postId: string,
  destination: string,
  attempt: number,
) {
  await db
    .prepare(`UPDATE destination_deliveries SET updated_at=?
      WHERE post_id=? AND destination=? AND status='sending' AND attempt=?`)
    .bind(new Date().toISOString(), postId, destination, attempt)
    .run();
}
