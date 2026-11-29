/** Parse a URL string and return it only when it uses `http:` or `https:`. */
export function parseHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

/** Type guard returning true when `raw` parses as an `http://` or `https://` URL. */
export function isHttpUrl(raw: string | null | undefined): raw is string {
  return Boolean(raw && parseHttpUrl(raw));
}

/** Parse and format an `http://` or `https://` URL, throwing on invalid input or protocol. */
export function normalizeHttpUrl(
  raw: string,
  options?: {
    stripTrailingSlash?: boolean;
    protocolError?: string;
  },
): string {
  const parsed = new URL(raw.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(options?.protocolError ?? "URL must use http:// or https://");
  }
  const formatted = parsed.toString();
  return options?.stripTrailingSlash ? formatted.replace(/\/+$/, "") : formatted;
}

/** Normalize an optional `http://` or `https://` URL string, treating empty values as `null`. */
export function normalizeOptionalHttpUrl(
  raw: string | null | undefined,
  stripTrailingSlash: boolean,
): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return normalizeHttpUrl(trimmed, { stripTrailingSlash });
}
