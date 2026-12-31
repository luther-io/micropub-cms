import { slugifyText } from "../posts/slug";

export const HANDLE_MIN_LENGTH = 2;
export const HANDLE_MAX_LENGTH = 40;

/** Seed reserved handles that would collide with instance routes; managed in D1 via Settings. */
export const SEED_RESERVED_HANDLES: readonly string[] = [
  "admin",
  "api",
  "auth",
  "health",
  "login",
  "media",
  "media-files",
  "micropub",
  "openapi",
  "token",
  "www",
];

/** Suggest a handle from a Site name. Prefill only: a submitted handle is validated as-is. */
export function deriveHandle(name: string): string {
  return slugifyText(name).slice(0, HANDLE_MAX_LENGTH).replace(/-+$/g, "");
}

/** Returns the format rule a handle breaks, or null. Reserved/taken checks hit D1 separately. */
export function handleRuleError(handle: string): string | null {
  if (handle.length < HANDLE_MIN_LENGTH || handle.length > HANDLE_MAX_LENGTH) {
    return `Handle must be ${HANDLE_MIN_LENGTH}–${HANDLE_MAX_LENGTH} characters.`;
  }
  if (!/^[a-z0-9-]+$/.test(handle)) {
    return "Handle may only use lowercase letters, digits, and hyphens.";
  }
  if (handle.startsWith("-") || handle.endsWith("-")) {
    return "Handle cannot start or end with a hyphen.";
  }
  return null;
}

export function handleTakenError(handle: string): string {
  return `Handle "${handle}" is already in use.`;
}

export function handleReservedError(handle: string): string {
  return `Handle "${handle}" is reserved.`;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** The Site's sign-in address on the CMS host. */
export function signInAddress(serverBaseUrl: string, handle: string): string {
  return `${defaultSiteUrl(serverBaseUrl, handle)}/`;
}

/** Base for post URLs when the Site has no separate public domain. */
export function defaultSiteUrl(serverBaseUrl: string, handle: string): string {
  return `${trimSlash(serverBaseUrl)}/sites/${handle}`;
}
