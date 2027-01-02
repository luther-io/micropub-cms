import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb, savedNotice } from "./helpers";

const bindings = env as unknown as Bindings;
const app = createApp({
  githubClient: createMockGitHubClient({
    "owner-code": { id: "1001", login: "owner" },
    alice: { id: "1002", login: "alice" },
  }),
});
const endpoint = "http://localhost:8787/admin/ferryman/";
const key = "fixture-key-never-return-this";
const mock = vi.fn<typeof fetch>();
const networks = (...names: string[]) =>
  Response.json({
    platforms: [
      ...names.map((platform) => ({ platform, connected: true })),
      { platform: "LINKEDIN", connected: false },
    ],
  });

async function account(code = "owner-code") {
  const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, bindings, code);
  const headers = { Cookie: cookieHeader };
  return {
    async page() {
      const res = await app.fetch(new Request(endpoint, { headers }), bindings);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      return res.text();
    },
    post(action: string, fields: Record<string, string>) {
      return app.fetch(
        new Request(`${endpoint}${action}/`, {
          method: "POST",
          headers,
          body: new URLSearchParams({ csrf_token: csrfToken, ...fields }),
        }),
        bindings,
      );
    },
  };
}

function revision(html: string) {
  const value = html.match(/name="revision" value="([^"]+)"/)?.[1];
  if (!value) throw new Error("No saved connection");
  return value;
}

beforeEach(async () => {
  await resetDb(bindings.DB);
  mock.mockReset();
  vi.stubGlobal("fetch", mock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("ferryman/ISC-1 verifies, filters and refreshes the connection without sending posts", async () => {
  const owner = await account();
  mock.mockResolvedValueOnce(networks("TWITTER", "BLUESKY", "THREADS", "MASTODON"));
  const saved = await owner.post("connect", { key });
  expect(savedNotice(saved).get("notice")).toBe("ferryman_saved");
  const html = await owner.page();
  expect(html).toContain("X, BLUESKY, THREADS, MASTODON");
  expect(html).not.toContain("LINKEDIN");
  expect(html).not.toContain(key);
  mock.mockResolvedValueOnce(networks("BLUESKY"));
  const refreshed = await owner.post("refresh", { revision: revision(html) });
  expect(savedNotice(refreshed).get("notice")).toBe("ferryman_refreshed");
  expect(await owner.page()).not.toContain("THREADS");
  expect(mock).toHaveBeenCalledTimes(2);
  for (const [url, init] of mock.mock.calls) {
    expect(url).toBe("https://ferryman.io/api/v1/connections");
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${key}`);
  }
});

it("ferryman/ISC-1 rejects invalid credentials, redirects and malformed discovery responses", async () => {
  const owner = await account();
  for (const response of [
    new Response(key, { status: 401 }),
    Response.redirect("https://example.org/"),
    Response.json({ error: key }),
  ]) {
    mock.mockResolvedValueOnce(response);
    const failed = await owner.post("connect", { key });
    expect(savedNotice(failed).get("notice")).toBe("ferryman_failed");
    expect(failed.headers.get("set-cookie")).not.toContain(key);
    expect(await owner.page()).not.toContain("Key saved");
  }
  expect(mock).toHaveBeenCalledTimes(3);
});

it("ferryman/ISC-2 binds the encrypted key to the signed-in owner and protects writes", async () => {
  const owner = await account();
  expect((await app.fetch(new Request(endpoint), bindings)).status).toBe(302);
  expect((await owner.post("connect", { key, csrf_token: "bad" })).status).toBe(403);
  mock.mockResolvedValueOnce(networks("THREADS"));
  await owner.post("connect", { key });
  const row = await bindings.DB.prepare("SELECT encrypted_key FROM ferryman_accounts").first<{
    encrypted_key: number[];
  }>();
  expect(row).toBeTruthy();
  expect(new TextDecoder().decode(new Uint8Array(row!.encrypted_key))).not.toContain(key);
  const token = revision(await owner.page());
  await new D1UserRepository(bindings.DB).createUserWithIdentity({
    username: "alice",
    provider: "github",
    providerUserId: "1002",
    providerUsername: "alice",
  });
  const other = await account("alice");
  expect(await other.page()).not.toContain("THREADS");
  await other.post("refresh", { revision: token });
  await other.post("dry-run", { revision: token, mode: "live", confirm: "publish" });
  expect(await owner.page()).toContain("Dry run: On");
  expect(mock).toHaveBeenCalledTimes(1);
});

it("requires refreshing a connection from before account checks before live posting", async () => {
  const owner = await account();
  mock.mockImplementation(async () => networks("THREADS"));
  await owner.post("connect", { key });
  await bindings.DB.prepare("UPDATE ferryman_accounts SET destinations=NULL").run();
  const original = revision(await owner.page());
  await owner.post("dry-run", { revision: original, mode: "live", confirm: "publish" });
  expect(await owner.page()).toContain("Dry run: On");
  await owner.post("refresh", { revision: original });
  await owner.post("dry-run", {
    revision: revision(await owner.page()),
    mode: "live",
    confirm: "publish",
  });
  expect(await owner.page()).toContain("Dry run: Off");
});

it("ferryman/ISC-3 requires explicit confirmation and rejects stale changes", async () => {
  const owner = await account();
  expect(await owner.page()).toContain("Dry run: On");
  mock.mockResolvedValueOnce(networks("THREADS"));
  await owner.post("connect", { key, mode: "live", confirm: "publish" });
  const original = revision(await owner.page());
  await owner.post("dry-run", { revision: original, mode: "live" });
  expect(await owner.page()).toContain("Dry run: On");
  const live = { revision: original, mode: "live", confirm: "publish" };
  await owner.post("dry-run", live);
  const html = await owner.page();
  expect(html).toContain("Dry run: Off");
  await owner.post("dry-run", { revision: revision(html), mode: "preview" });
  await owner.post("dry-run", live);
  expect(await owner.page()).toContain("Dry run: On");
});
