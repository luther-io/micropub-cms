import type { Bindings } from "../env";

const utf8 = new TextEncoder();

export async function credentialKey(
  env: Bindings,
  siteId: string,
  purpose: "bluesky-app-password-v1" | "threads-access-token-v1",
) {
  const secret = await crypto.subtle.importKey(
    "raw",
    utf8.encode(env.SESSION_SECRET.trim()),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8.encode(siteId),
      info: utf8.encode(purpose),
    },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
