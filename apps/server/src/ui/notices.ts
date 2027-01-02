export type NoticeTone = "success" | "error" | "info";

export interface NoticeBanner {
  readonly tone: NoticeTone;
  readonly text: string;
}

const NOTICE_MAP = {
  ferryman_storage: {
    tone: "error",
    text: "The CMS could not read or save the connection. Check storage and reconnect if the session secret changed.",
  },
  ferryman_saved: { tone: "success", text: "Ferryman key verified and saved. Dry run is on." },
  ferryman_refreshed: { tone: "success", text: "Ferryman networks refreshed." },
  ferryman_failed: {
    tone: "error",
    text: "Could not verify Ferryman. Check the API key and try again. Saved settings are unchanged.",
  },
  ferryman_mode: { tone: "success", text: "Dry run setting updated." },
  ferryman_conflict: {
    tone: "error",
    text: "Refresh networks, review your current Dry run setting and confirm the change.",
  },
  site_created: { tone: "success", text: "Site created." },
  site_updated: { tone: "success", text: "Site changes saved." },
  site_default_updated: { tone: "success", text: "Default site updated." },
  site_deleted: { tone: "success", text: "Site deleted." },
  token_revoked: { tone: "success", text: "Access token revoked." },
  connection_revoked: { tone: "success", text: "App connection revoked." },
  connection_renamed: { tone: "success", text: "Connection name updated." },
  token_deleted: { tone: "success", text: "Access token deleted." },
  logged_out: { tone: "info", text: "Signed out of this session." },
  sessions_revoked: { tone: "info", text: "Signed out of all active sessions." },
  reserved_handle_added: { tone: "success", text: "Handle reserved." },
  reserved_handle_renamed: { tone: "success", text: "Reserved handle updated." },
  reserved_handle_removed: { tone: "success", text: "Reserved handle removed." },
  reserved_handle_conflict: {
    tone: "error",
    text: "The reservation changed or that handle is already reserved. Check the list and try again.",
  },
  reserved_handle_invalid: {
    tone: "error",
    text: "That handle is not valid. Use 2–40 lowercase letters, digits, and hyphens, not starting or ending with a hyphen.",
  },
  media_backfilled: {
    tone: "success",
    text: "WebP display variants and camera EXIF backfilled.",
  },
  media_backfill_noop: {
    tone: "info",
    text: "All media assets on this site already have WebP display variants and EXIF metadata.",
  },
  media_backfill_partial: {
    tone: "error",
    text: "Some media assets could not be backfilled. Check server logs and try again.",
  },
  post_deleted: { tone: "success", text: "Post deleted. You can restore it from this page." },
  post_restored: { tone: "success", text: "Post restored." },
  post_restored_draft: {
    tone: "info",
    text: "Post restored as a draft, because its photo, video or link is missing.",
  },
  media_deleted: { tone: "success", text: "Media deleted." },
  media_delete_failed: {
    tone: "error",
    text: "The file was removed from your posts, but could not be fully erased. Delete it again.",
  },
  video_retried: { tone: "success", text: "Conversion started. Reload Media to check on it." },
  media_rights_saved: { tone: "success", text: "Copyright and license details saved." },
  locations_complete: {
    tone: "success",
    text: "Location backfill complete. Photos without GPS were skipped.",
  },
  locations_more: {
    tone: "info",
    text: "Batch finished. Continue the location backfill to check more photos.",
  },
  locations_throttled: {
    tone: "info",
    text: "Maps.co rate limit reached. Progress saved. Wait a while and try again.",
  },
  locations_disabled: {
    tone: "info",
    text: "Location backfill stopped because lookups were turned off.",
  },
  locations_partial: {
    tone: "error",
    text: "Some locations could not be resolved. Run the backfill again to retry. Saved locations will be skipped.",
  },
} as const satisfies Record<string, NoticeBanner>;

export type NoticeKey = keyof typeof NOTICE_MAP;

/** Resolve an allowlisted notice key into a safe banner message. */
export function resolveNotice(raw: string | null | undefined): NoticeBanner | null {
  if (!raw) return null;
  if (!Object.hasOwn(NOTICE_MAP, raw)) return null;
  return NOTICE_MAP[raw as NoticeKey];
}
