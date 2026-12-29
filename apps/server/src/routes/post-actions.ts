import type { Context } from "hono";
import { getAppRepos, getMediaStore, getOriginalsStore, type AppEnv } from "../context";
import type { DeployHookEvent } from "../deploy/deploy-hook";
import { scheduleDeployHook } from "../deploy/schedule-hook";
import { isDeleting, type MediaAssetRecord } from "../media/media-repo";
import { hasUnfinishedVideo } from "../media/video";
import { missingProperty, nextMonotonicTimestamp, type PostRecord } from "../posts/types";
import { startWait } from "../publication/publication";
import type { SiteRecord } from "../sites/site-repo";

/** Start the site build, unless the post's video is still converting. That starts it when ready. */
export async function scheduleBuild(
  c: Context<AppEnv>,
  site: SiteRecord,
  event: DeployHookEvent,
  post: PostRecord,
) {
  if (post.status === "published" && post.videos.length > 0) {
    // The post is already saved, so a failed check must not make the client send it again.
    const unfinished = await hasUnfinishedVideo(c.env.DB, post.id).catch(() => false);
    if (unfinished) return;
  }
  scheduleDeployHook(c, site, event, post.canonicalUrl);
}

export async function schedulePublication(c: Context<AppEnv>, post: PostRecord) {
  try {
    await startWait(c.env, post);
  } catch (error) {
    console.error("Could not schedule publication", {
      siteId: post.siteId,
      postId: post.id,
      error: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

/** Soft-delete a Post and take it off the site. */
export async function deletePost(c: Context<AppEnv>, site: SiteRecord, post: PostRecord) {
  const deleted = await getAppRepos(c).posts.softDelete(post.id, site.id, new Date().toISOString());
  if (deleted && post.status === "published") {
    scheduleDeployHook(c, site, "post.deleted", post.canonicalUrl);
  }
}

/** Restore a soft-deleted Post, as a draft if it can no longer be published. */
export async function restorePost(c: Context<AppEnv>, site: SiteRecord, post: PostRecord) {
  const status = missingProperty(post) ? "draft" : post.status;
  const restored = await getAppRepos(c).posts.undelete(
    post.id,
    site.id,
    nextMonotonicTimestamp(post.updatedAt),
    status,
  );
  if (restored && status === "published") {
    await scheduleBuild(c, site, "post.undeleted", post);
    await schedulePublication(c, { ...post, deletedAt: null });
  }
}

/** What deleting a Media Asset would do to the Site's Posts. */
export interface MediaUsage {
  /** Live Posts with the file in their text. They block deletion. */
  inText: PostRecord[];
  /** Deleted Posts that use the file anywhere. It will be missing if they are restored. */
  deleted: PostRecord[];
  /** Live Posts that keep something to show. */
  unlinked: PostRecord[];
  /** Published Posts that lose their last photo or video. */
  drafted: PostRecord[];
}

const publicKeys = (asset: MediaAssetRecord) => [
  ...new Set([asset.r2Key, ...Object.values(asset.variants).map((variant) => variant.r2Key)]),
];

export async function mediaUsage(
  c: Context<AppEnv>,
  site: SiteRecord,
  asset: MediaAssetRecord,
): Promise<MediaUsage> {
  const keys = publicKeys(asset);
  const uses = (text: string) => keys.some((key) => text.includes(key));
  const usage: MediaUsage = { inText: [], deleted: [], unlinked: [], drafted: [] };
  for (const post of await getAppRepos(c).posts.listUsingMedia(site.id, keys)) {
    if (post.deletedAt) {
      usage.deleted.push(post);
      continue;
    }
    if (uses(post.content)) usage.inText.push(post);
    const photos = post.photos.filter(({ value }) => !uses(value));
    const videos = post.videos.filter(({ value }) => !uses(value));
    if (photos.length === post.photos.length && videos.length === post.videos.length) continue;
    const drafted = post.status === "published" && missingProperty({ ...post, photos, videos });
    (drafted ? usage.drafted : usage.unlinked).push(post);
  }
  return usage;
}

/**
 * Unlink a Media Asset from its Posts, then erase its files. Returns false if a file could not be
 * erased. The asset stays listed in that case, so the owner can delete it again.
 */
export async function deleteMedia(
  c: Context<AppEnv>,
  site: SiteRecord,
  asset: MediaAssetRecord,
  usage: MediaUsage,
): Promise<boolean> {
  const { posts, media } = getAppRepos(c);
  const keys = publicKeys(asset);
  await media.markDeleting(site.id, asset.id);
  await posts.unlinkMedia(site.id, keys, new Date().toISOString());

  const published = usage.unlinked.filter((post) => post.status === "published");
  // An interrupted attempt may have changed the posts without starting a build.
  if (published.length + usage.drafted.length > 0 || isDeleting(asset))
    scheduleDeployHook(c, site, "media.deleted");
  for (const { id } of published) {
    // Deleting a video that couldn't be converted releases a Post that was held for it.
    const post = await posts.findById(id);
    if (post) await schedulePublication(c, post);
  }

  const mediaStore = getMediaStore(c);
  try {
    await Promise.all([
      ...keys.map((key) => mediaStore.delete(key)),
      ...(asset.originalR2Key ? [getOriginalsStore(c).delete(asset.originalR2Key)] : []),
    ]);
  } catch (error) {
    console.error("Could not erase media files", {
      siteId: site.id,
      assetId: asset.id,
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return false;
  }
  await media.delete(site.id, asset.id);
  return true;
}
