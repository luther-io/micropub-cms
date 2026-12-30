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

function isDisallowedIpv4Bytes(a: number, b: number, c: number, d: number): boolean {
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4Bytes(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function parseIpv6Groups(host: string): number[] | null {
  let inner = host;
  if (inner.startsWith("[") && inner.endsWith("]")) {
    inner = inner.slice(1, -1);
  }
  const zoneIdx = inner.indexOf("%");
  if (zoneIdx !== -1) {
    inner = inner.slice(0, zoneIdx);
  }
  if (!inner) return null;

  const halves = inner.split("::");
  if (halves.length > 2) return null;

  const parseSegment = (seg: string): number[] | null => {
    if (!seg) return [];
    const tokens = seg.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Bytes(tok);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseSegment(halves[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(halves[0]!);
  const right = parseSegment(halves[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isDisallowedIpv6Groups(g: number[]): boolean {
  const allZero = g.every((part) => part === 0);
  if (allZero) return true; // ::
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0 &&
    g[6] === 0 &&
    g[7] === 1
  ) {
    return true; // ::1
  }
  const first = g[0]!;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (first === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
  if (first === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32 documentation

  // IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96
  const isV4Mapped =
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    (g[5] === 0xffff || g[5] === 0);
  // NAT64 64:ff9b::/96
  const isNat64 =
    g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
  if (isV4Mapped || isNat64) {
    return isDisallowedIpv4Bytes(g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff);
  }
  // 6to4 2002::/16
  if (first === 0x2002) {
    return isDisallowedIpv4Bytes(g[1]! >> 8, g[1]! & 0xff, g[2]! >> 8, g[2]! & 0xff);
  }
  return false;
}

function isDisallowedHostname(rawHostname: string): boolean {
  let host = rawHostname.toLowerCase();
  while (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  if (!host) return true;

  if (host.startsWith("[") || host.includes(":")) {
    const groups = parseIpv6Groups(host);
    return groups ? isDisallowedIpv6Groups(groups) : true;
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host.endsWith(".localdomain")
  ) {
    return true;
  }

  const ipv4 = parseIpv4Bytes(host);
  if (ipv4) {
    return isDisallowedIpv4Bytes(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }

  // Reject single-label hostnames (must contain at least one dot).
  if (!host.includes(".")) {
    return true;
  }

  return false;
}

/** Parse an address the server may fetch: HTTP or HTTPS, on a public host, without credentials. */
export function parsePublicHttpUrl(raw: string): URL | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.username || parsed.password) return null;
  return isDisallowedHostname(parsed.hostname) ? null : parsed;
}

/** Validate a deploy webhook URL as a public HTTPS endpoint without embedded credentials. */
export function assertSafeDeployWebhookUrl(raw: string): URL {
  const parsed = new URL(raw.trim());
  if (parsed.protocol !== "https:") {
    throw new Error("Deploy webhook URL must use https://");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Deploy webhook URL must not contain embedded credentials");
  }
  if (isDisallowedHostname(parsed.hostname)) {
    throw new Error("Deploy webhook URL must point to a public HTTPS host");
  }
  return parsed;
}

/** Normalize an optional deploy webhook URL string, enforcing public HTTPS rules. */
export function normalizeDeployWebhookUrl(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return assertSafeDeployWebhookUrl(trimmed).toString();
}
