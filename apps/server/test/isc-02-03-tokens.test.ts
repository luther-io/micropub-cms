import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Hex } from "../src/crypto";
import { D1TokenRepository } from "../src/auth/token-repo";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings & {
  TEST_MIGRATIONS?: Array<{ name: string; queries: string[] }>;
};

describe("ISC-2 & ISC-3: scoped access token management and Bearer auth protection", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function setupOwnerAndSites() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Main", site_url: "https://main.example.com" }),
      }),
      testEnv,
    );
    const { site } = (await siteRes.json()) as { site: { id: string } };
    return { app, cookieHeader, csrfToken, siteId: site.id };
  }

  it("ISC-2: mints multiple named scoped tokens, stores only SHA-256 hashes, and revokes individually", async () => {
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    // Missing CSRF token is rejected on POST /admin/tokens
    const missingCsrfRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Blocked", scopes: "read" }),
      }),
      testEnv,
    );
    expect(missingCsrfRes.status).toBe(403);

    const mint1Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "OutPost Mac",
          scopes: "create update delete media",
          site_id: siteId,
        }),
      }),
      testEnv,
    );
    expect(mint1Res.status).toBe(201);
    const mint1 = (await mint1Res.json()) as {
      token: string;
      record: { id: string; siteId: string };
    };
    expect(mint1.token).toMatch(/^mp_[a-f0-9]+$/);
    expect(mint1.record.siteId).toBe(siteId);

    const mint2Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Site Build", scopes: "read", site_id: siteId }),
      }),
      testEnv,
    );
    expect(mint2Res.status).toBe(201);
    const mint2 = (await mint2Res.json()) as { token: string; record: { id: string } };

    // Verify plaintext is NEVER stored in D1
    const { results } = await testEnv.DB.prepare("SELECT token_hash FROM access_tokens").all<{
      token_hash: string;
    }>();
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
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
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
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    // Unauthenticated admin JSON returns 401; Micropub and Media return 401
    expect(
      (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            headers: { Accept: "application/json" },
          }),
          testEnv,
        )
      ).status,
    ).toBe(401);
    expect(
      (await app.fetch(new Request("http://localhost:8787/micropub?q=config"), testEnv)).status,
    ).toBe(401);
    expect(
      (await app.fetch(new Request("http://localhost:8787/media", { method: "POST" }), testEnv))
        .status,
    ).toBe(401);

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
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name: "ReadOnly", scopes: "read", site_id: siteId }),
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
        body: new URLSearchParams({
          access_token: mintRead.token,
          h: "entry",
          content: "hi",
        }).toString(),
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

  it("renders a copy button and live status region when minting a token from the HTML form", async () => {
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    const res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          name: "Browser Mint",
          scopes: "create update delete media read draft",
          site_id: siteId,
        }).toString(),
      }),
      testEnv,
    );

    expect(res.status).toBe(201);
    const html = await res.text();
    expect(html).toMatch(/<code id="minted-token">mp_[a-f0-9]+<\/code>/);
    expect(html).toContain(
      '<button type="button" class="copy-button" command="--copy" commandfor="minted-token">Copy token</button>',
    );
    expect(html).toContain('<span class="tip" role="status"></span>');
    expect(html).toContain("navigator.clipboard.writeText");
  });

  it("renders scopes as accessible checkboxes in /admin/tokens and handles multi-checkbox form submission and invalid scopes", async () => {
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    const pageRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      }),
      testEnv,
    );
    expect(pageRes.status).toBe(200);
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain('<fieldset class="access-picker"');
    expect(pageHtml).toContain("<legend>Access</legend>");
    for (const scope of ["create", "update", "delete", "media", "read", "draft"]) {
      expect(pageHtml).toMatch(
        new RegExp(
          `<input(?=[^>]*type="checkbox")(?=[^>]*id="token-scope-${scope}")(?=[^>]*name="scopes")(?=[^>]*value="${scope}")(?=[^>]*checked(?:="")?)[^>]*>`,
        ),
      );
    }

    const params = new URLSearchParams();
    params.append("csrf_token", csrfToken);
    params.append("name", "Checked Token");
    params.append("site_id", siteId);
    params.append("scopes", "create");
    params.append("scopes", "read");
    params.append("scopes", "draft");

    const mintRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: params.toString(),
      }),
      testEnv,
    );
    expect(mintRes.status).toBe(201);
    const mintHtml = await mintRes.text();
    expect(mintHtml).toMatch(/<code id="minted-token">mp_[a-f0-9]+<\/code>/);

    const listRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(listRes.status).toBe(200);
    const { tokens } = (await listRes.json()) as {
      tokens: Array<{ name: string; scopes: string[] }>;
    };
    const checkedToken = tokens.find((t) => t.name === "Checked Token");
    expect(checkedToken?.scopes).toEqual(["create", "read", "draft"]);

    const typoRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Typo Token", scopes: "craete", site_id: siteId }),
      }),
      testEnv,
    );
    expect(typoRes.status).toBe(400);

    const emptyRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          name: "Empty Scopes",
          site_id: siteId,
        }).toString(),
      }),
      testEnv,
    );
    expect(emptyRes.status).toBe(400);
  });

  it("tracks lastUsedAt (Last seen) and supports permanently deleting active or revoked tokens", async () => {
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    const mint1Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Tracked Token", scopes: "read", site_id: siteId }),
      }),
      testEnv,
    );
    expect(mint1Res.status).toBe(201);
    const mint1 = (await mint1Res.json()) as {
      token: string;
      record: { id: string; lastUsedAt: string | null };
    };
    expect(mint1.record.lastUsedAt).toBeNull();

    const mint2Res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Active To Delete", scopes: "read", site_id: siteId }),
      }),
      testEnv,
    );
    expect(mint2Res.status).toBe(201);
    const mint2 = (await mint2Res.json()) as { token: string; record: { id: string } };

    // Before first use: Last seen: Never and both /revoke and /delete forms present
    const beforeHtmlRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      }),
      testEnv,
    );
    const beforeHtml = await beforeHtmlRes.text();
    expect(beforeHtml).toContain("Last seen: Never");
    expect(beforeHtml).toContain(`/admin/tokens/${mint1.record.id}/revoke`);
    expect(beforeHtml).toContain(`/admin/tokens/${mint1.record.id}/delete`);

    // Using token populates lastUsedAt
    const useRes = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${mint1.token}` },
      }),
      testEnv,
    );
    expect(useRes.status).toBe(200);

    const afterListJson = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          headers: { Cookie: cookieHeader, Accept: "application/json" },
        }),
        testEnv,
      )
    ).json()) as { tokens: Array<{ id: string; lastUsedAt: string | null }> };
    const trackedAfterUse = afterListJson.tokens.find((t) => t.id === mint1.record.id);
    expect(trackedAfterUse?.lastUsedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const afterHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(afterHtml).toMatch(
      new RegExp(
        `Last seen: <time data-relative(?:="")? datetime="${trackedAfterUse!.lastUsedAt}"`,
      ),
    );

    // Revoke token 1: stays visible with Delete form (no Revoke form), then Delete removes it from D1
    const revokeRes = await app.fetch(
      new Request(`http://localhost:8787/admin/tokens/${mint1.record.id}/revoke`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(revokeRes.status).toBe(200);

    const revokedHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(revokedHtml).not.toContain(`/admin/tokens/${mint1.record.id}/revoke`);
    expect(revokedHtml).toContain(`/admin/tokens/${mint1.record.id}/delete`);

    const del1Res = await app.fetch(
      new Request(`http://localhost:8787/admin/tokens/${mint1.record.id}/delete`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(del1Res.status).toBe(200);

    // Deleting active token 2 via DELETE immediately invalidates it and removes from D1
    const del2Res = await app.fetch(
      new Request(`http://localhost:8787/admin/tokens/${mint2.record.id}`, {
        method: "DELETE",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken },
      }),
      testEnv,
    );
    expect(del2Res.status).toBe(200);

    const afterDeleteUse = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${mint2.token}` },
      }),
      testEnv,
    );
    expect(afterDeleteUse.status).toBe(401);

    const remainingList = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          headers: { Cookie: cookieHeader, Accept: "application/json" },
        }),
        testEnv,
      )
    ).json()) as { tokens: Array<{ id: string }> };
    expect(remainingList.tokens).toHaveLength(0);

    // Deleting non-existent ID returns 404
    const missingDelRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens/nonexistent/delete", {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(missingDelRes.status).toBe(404);
  });

  it("sets Cache-Control: no-store and Pragma: no-cache on minted token HTML and JSON responses", async () => {
    const { app, cookieHeader, csrfToken, siteId } = await setupOwnerAndSites();

    const htmlMintRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          name: "Browser Mint",
          scopes: "read",
          site_id: siteId,
        }).toString(),
      }),
      testEnv,
    );
    expect(htmlMintRes.status).toBe(201);
    expect(htmlMintRes.headers.get("cache-control")).toBe("no-store");
    expect(htmlMintRes.headers.get("pragma")).toBe("no-cache");

    const jsonMintRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "JSON Mint", scopes: "read", site_id: siteId }),
      }),
      testEnv,
    );
    expect(jsonMintRes.status).toBe(201);
    expect(jsonMintRes.headers.get("cache-control")).toBe("no-store");
    expect(jsonMintRes.headers.get("pragma")).toBe("no-cache");
  });

  it("ISC-2: POST /admin/tokens requires site_id", async () => {
    const { app, cookieHeader, csrfToken } = await setupOwnerAndSites();
    const res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "No site", scopes: "read" }),
      }),
      testEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_request",
      error_description: "site_id is required",
    });
  });

  it("ISC-2: POST /admin/tokens rejects a site that is not the user's", async () => {
    const { app, cookieHeader, csrfToken } = await setupOwnerAndSites();
    const res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Wrong site", scopes: "read", site_id: "nope" }),
      }),
      testEnv,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_request",
      error_description: "Unknown site_id",
    });
  });

  it("ISC-2: mintToken rejects a missing siteId", async () => {
    await setupOwnerAndSites();
    const repo = new D1TokenRepository(testEnv.DB);
    const user = await testEnv.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    await expect(
      repo.mintToken({ userId: user!.id, siteId: "", name: "x", scopes: ["read"] }),
    ).rejects.toThrow("Token site is required");
  });

  async function insertToken(id: string, userId: string, siteId: string | null, plaintext: string) {
    await testEnv.DB.prepare(
      `INSERT INTO access_tokens (id, user_id, site_id, name, token_hash, scopes, created_at)
       VALUES (?, ?, ?, 'old', ?, 'create read', ?)`,
    )
      .bind(id, userId, siteId, await sha256Hex(plaintext), new Date().toISOString())
      .run();
  }

  it("ISC-3: rejects an active token with no site", async () => {
    const { app } = await setupOwnerAndSites();
    const user = await testEnv.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    const plaintext = "mp_unpinned_test_token";
    await insertToken("t-null", user!.id, null, plaintext);
    const res = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${plaintext}` },
      }),
      testEnv,
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: "unauthorized",
      error_description: "Invalid or revoked access token",
    });
  });

  it("ISC-3: migration 0008 deletes tokens with no site", async () => {
    const { siteId } = await setupOwnerAndSites();
    const user = await testEnv.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    await insertToken("t-null", user!.id, null, "mp_null_token");
    await insertToken("t-pinned", user!.id, siteId, "mp_pinned_token");
    const migration = testEnv.TEST_MIGRATIONS?.find((m) =>
      m.name.startsWith("0008_delete_unpinned_tokens"),
    );
    expect(migration).toBeDefined();
    for (const query of migration!.queries) {
      await testEnv.DB.exec(query);
    }
    const { results } = await testEnv.DB.prepare("SELECT id FROM access_tokens").all<{
      id: string;
    }>();
    expect(results.map((r) => r.id)).toEqual(["t-pinned"]);
  });
});
