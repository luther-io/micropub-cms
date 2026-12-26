import { parseHttpUrl } from "../http-url";

/** Who owns a Media Asset. A missing record means the Site owner's default applies. */
export interface MediaRights {
  creator: string | null;
  copyrightNotice: string | null;
  licenseUrl: string | null;
  sourceUrl: string | null;
}

export type MediaRightsField = keyof MediaRights;

const MAX_LENGTH = { text: 500, url: 2048 };

/** Trims values, treats blanks as unset, and lists the fields that cannot be saved. */
export function normalizeRights(input: Partial<Record<MediaRightsField, unknown>>): {
  rights: MediaRights | null;
  invalid: MediaRightsField[];
} {
  const invalid: MediaRightsField[] = [];
  const read = (field: MediaRightsField, kind: "text" | "url"): string | null => {
    const raw = input[field] ?? "";
    const text = typeof raw === "string" ? raw.trim() : null;
    if (text === "") return null;
    const value = text && kind === "url" ? parseHttpUrl(text)?.href : text;
    if (value && value.length <= MAX_LENGTH[kind]) return value;
    invalid.push(field);
    return null;
  };
  const rights: MediaRights = {
    creator: read("creator", "text"),
    copyrightNotice: read("copyrightNotice", "text"),
    licenseUrl: read("licenseUrl", "url"),
    sourceUrl: read("sourceUrl", "url"),
  };
  return { rights: Object.values(rights).some(Boolean) ? rights : null, invalid };
}

export function parseRights(raw: string | null): MediaRights | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? normalizeRights(parsed).rights : null;
  } catch {
    return null;
  }
}
