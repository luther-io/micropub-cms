export type NoticeTone = "success" | "error" | "info";

export interface NoticeBanner {
  readonly tone: NoticeTone;
  readonly text: string;
}

const NOTICE_MAP = {
  site_created: { tone: "success", text: "Site created." },
  site_updated: { tone: "success", text: "Site changes saved." },
  site_default_updated: { tone: "success", text: "Default site updated." },
  site_deleted: { tone: "success", text: "Site deleted." },
  token_revoked: { tone: "success", text: "Access token revoked." },
  token_deleted: { tone: "success", text: "Access token deleted." },
  logged_out: { tone: "info", text: "Signed out of this session." },
  sessions_revoked: { tone: "info", text: "Signed out of all active sessions." },
} as const satisfies Record<string, NoticeBanner>;

export type NoticeKey = keyof typeof NOTICE_MAP;

/** Resolve an allowlisted `?notice=` query parameter into a safe banner message. */
export function resolveNotice(raw: string | undefined): NoticeBanner | null {
  if (!raw) return null;
  if (!Object.hasOwn(NOTICE_MAP, raw)) return null;
  return NOTICE_MAP[raw as NoticeKey];
}
