import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("ISC-2 & ISC-3: scoped access token management and Bearer auth protection", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function setupOwnerAndSites() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: "Main", site_url: "https://main.example.com" }),
      }),
      testEnv,
    );
    const { site } = (await siteRes.json()) as { site: { id: string } };
    return { app, cookieHeader, siteId: site.id };
  }

  it("ISC-2: mints multiple named scoped tokens, stores only SHA-256 hashes, and revokes individually", async () => {
    const { app, cookieHeader, siteId } = await setupOwnerAndSites();

    const mint1Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: "OutPost Mac", scopes: "create update delete media", site_id: siteId }),
      }),
      testEnv,
    );
    expect(mint1Res.status).toBe(201);
    const mint1 = (await mint1Res.json()) as { token: string; record: { id: string; siteId: string } };
    expect(mint1.token).toMatch(/^mp_[a-f0-9]+$/);
    expect(mint1.record.siteId).toBe(siteId);

    const mint2Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: "Site Build", scopes: "read" }),
      }),
      testEnv,
    );
    expect(mint2Res.status).toBe(201);
    const mint2 = (await mint2Res.json()) as { token: string; record: { id: string } };

    // Verify plaintext is NEVER stored in D1
    const { results } = await testEnv.DB.prepare("SELECT token_hash FROM access_tokens").all<{ token_hash: string }>();
    expect(results).toHaveLength(2);
    for (const row of results) {
      expect(row.token_hash).not.toBe(mint1.token);
      expect(row.token_hash).not.toBe(mint2.token);
      expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    }

    // Revoke token 1; token 1 fails with 401 while token 2 keeps working
    const revokeRes = await app.fetch(
      new Request(`http://localhost:8787/admin/tokens/${mint1.record.id}/revoke`, {
        method: "POST",
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(revokeRes.status).toBe(200);

    const t1AfterRevoke = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${mint1.token}` },
      }),
      testEnv,
    );
    expect(t1AfterRevoke.status).toBe(401);

    const t2AfterRevoke = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${mint2.token}` },
      }),
      testEnv,
    );
    expect(t2AfterRevoke.status).not.toBe(401);
    expect(t2AfterRevoke.status).not.toBe(403);
  });

  it("ISC-3: rejects missing, invalid, revoked, or under-scoped requests across Micropub, media, and admin", async () => {
    const { app, cookieHeader } = await setupOwnerAndSites();

    // Unauthenticated admin JSON returns 401; Micropub and Media return 401
    expect(
      (await app.fetch(new Request("http://localhost:8787/admin/tokens", { headers: { Accept: "application/json" } }), testEnv)).status,
    ).toBe(401);
    expect((await app.fetch(new Request("http://localhost:8787/micropub?q=config"), testEnv)).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost:8787/media", { method: "POST" }), testEnv)).status).toBe(401);

    // Invalid token rejected
    expect(
      (
        await app.fetch(
          new Request("http://localhost:8787/micropub?q=config", {
            headers: { Authorization: "Bearer mp_bogus" },
          }),
          testEnv,
        )
      ).status,
    ).toBe(401);

    // Read-only token gets 403 on write endpoints (header & form-body access_token)
    const mintRead = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          method: "POST",
          headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ name: "ReadOnly", scopes: "read" }),
        }),
        testEnv,
      )
    ).json()) as { token: string };

    const writeHeaderRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${mintRead.token}` },
      }),
      testEnv,
    );
    expect(writeHeaderRes.status).toBe(403);

    const writeBodyRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_token: mintRead.token, h: "entry", content: "hi" }).toString(),
      }),
      testEnv,
    );
    expect(writeBodyRes.status).toBe(403);

    const mediaWriteRes = await app.fetch(
      new Request("http://localhost:8787/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${mintRead.token}` },
      }),
      testEnv,
    );
    expect(mediaWriteRes.status).toBe(403);
  });
});
