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

describe("server/ISC-2 & server/ISC-3: scoped access token management and Bearer auth protection", () => {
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
    const { site } = (await siteRes.json()) as { site: { id: string; slug: string } };
    return { app, cookieHeader, csrfToken, siteId: site.id, siteSlug: site.slug };
  }

  it("server/ISC-2: mints multiple named scoped tokens, stores only SHA-256 hashes, and revokes individually", async () => {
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

  it("server/ISC-3: rejects missing, invalid, revoked, or under-scoped requests across Micropub, media, and admin", async () => {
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
    const { app, cookieHeader, csrfToken, siteId, siteSlug } = await setupOwnerAndSites();

    const res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          site_id: siteId,
          name: "Browser Mint",
          scopes: "create update delete media read draft",
        }).toString(),
      }),
      testEnv,
    );

    expect(res.status).toBe(201);
    const html = await res.text();
    expect(html).toMatch(/<code id="minted-token">mp_[a-f0-9]+<\/code>/);
    expect(html).toContain(
      '<button type="button" class="copy-button" command="--copy" commandfor="minted-token" aria-label="Copy token" title="Copy token">',
    );
    expect(html).toContain('<span class="tip" role="status"></span>');
    expect(html).toContain("navigator.clipboard.writeText");
    expect(html).toContain("Endpoints for this token");
    expect(html).toContain("Micropub endpoint");
    expect(html).toContain(
      '<code id="minted-micropub" class="code-uri" translate="no">http://localhost:8787/micropub</code>',
    );
    expect(html).toContain('commandfor="minted-micropub"');
    expect(html).toContain('commandfor="minted-media"');
    expect(html).toContain("http://localhost:8787/media?q=source");
    expect(html).toContain('commandfor="minted-base"');
    expect(html).toContain("MPCMS_URL for the Astro loader");
    expect(html).toContain('commandfor="minted-site"');
    expect(html).toContain("MPCMS_SITE for the Astro loader");
  });

  it("renders the access picker with scope checkboxes on the site Tokens page and handles multi-checkbox form submission and invalid scopes", async () => {
    const { app, cookieHeader, csrfToken, siteId, siteSlug } = await setupOwnerAndSites();

    const pageRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      }),
      testEnv,
    );
    expect(pageRes.status).toBe(200);
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain(`commandfor="site-${siteId}-micropub"`);
    expect(pageHtml).toContain('<fieldset class="access-picker"');
    expect(pageHtml).toContain("<legend>Access</legend>");
    expect(pageHtml).toContain("IndieWeb connection details");
    expect(pageHtml).toContain(`commandfor="site-${siteId}-signin"`);
    expect(pageHtml).toContain(`http://localhost:8787/sites/${siteSlug}/`);
    expect(pageHtml).not.toContain("/sites//");
    expect(pageHtml).toContain(`commandfor="site-${siteId}-base"`);
    expect(pageHtml).toContain(`commandfor="site-${siteId}-site"`);
    expect(pageHtml).toContain("MPCMS_SITE for the Astro loader");
    for (const scope of ["create", "update", "delete", "media", "read", "draft"]) {
      const checkbox = pageHtml.match(
        new RegExp(`<input[^>]*id="token-scope-${scope}"[^>]*>`),
      )?.[0];
      expect(checkbox).toBeDefined();
      expect(checkbox).toContain('type="checkbox"');
      expect(checkbox).toContain('name="scopes"');
      expect(checkbox).toContain(`value="${scope}"`);
      expect(checkbox?.includes("checked")).toBe(scope === "read");
    }

    const params = new URLSearchParams();
    params.append("csrf_token", csrfToken);
    params.append("site_id", siteId);
    params.append("name", "Checked Token");
    params.append("scopes", "create");
    params.append("scopes", "read");
    params.append("scopes", "draft");

    const mintRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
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
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          site_id: siteId,
          name: "Empty Scopes",
        }).toString(),
      }),
      testEnv,
    );
    expect(emptyRes.status).toBe(400);
  });

  it("tracks lastUsedAt (Last used) and supports permanently deleting active or revoked tokens", async () => {
    const { app, cookieHeader, csrfToken, siteId, siteSlug } = await setupOwnerAndSites();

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

    // Before first use: Last used: Never and both /revoke and /delete forms present
    const beforeHtmlRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      }),
      testEnv,
    );
    const beforeHtml = await beforeHtmlRes.text();
    expect(beforeHtml).toContain("Last used: Never");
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
        new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(afterHtml).toMatch(
      new RegExp(
        `Last used: <time data-relative(?:="")? datetime="${trackedAfterUse!.lastUsedAt}"`,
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
        new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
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
    const { app, cookieHeader, csrfToken, siteId, siteSlug } = await setupOwnerAndSites();

    const htmlMintRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          site_id: siteId,
          name: "Browser Mint",
          scopes: "read",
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

  it("server/ISC-2: POST /admin/tokens requires site_id", async () => {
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

  it("server/ISC-2: POST /admin/tokens rejects a site that is not the user's", async () => {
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

  it("server/ISC-2: mintToken rejects a missing siteId", async () => {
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

  it("server/ISC-3: rejects an active token with no site", async () => {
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

  it("server/ISC-3: migration 0008 deletes tokens with no site", async () => {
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

describe("server/ISC-2: per-site Tokens page", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  type SiteJson = { id: string; slug: string; name: string };
  type MintJson = { token: string; record: { id: string; name: string; siteId: string } };

  async function setupTwoSites() {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    async function postJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
      const res = await app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        }),
        testEnv,
      );
      expect(res.status).toBeLessThan(300);
      return (await res.json()) as T;
    }

    async function get(path: string, accept = "text/html"): Promise<Response> {
      return app.fetch(
        new Request(`http://localhost:8787${path}`, {
          headers: { Cookie: cookieHeader, Accept: accept },
        }),
        testEnv,
      );
    }

    async function getHtml(path: string): Promise<string> {
      const res = await get(path);
      expect(res.status).toBe(200);
      return res.text();
    }

    async function postForm(
      path: string,
      fields: Record<string, string | string[]>,
    ): Promise<Response> {
      const params = new URLSearchParams();
      params.append("csrf_token", csrfToken);
      for (const [key, value] of Object.entries(fields)) {
        for (const v of Array.isArray(value) ? value : [value]) params.append(key, v);
      }
      return app.fetch(
        new Request(`http://localhost:8787${path}`, {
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
    }

    const siteA = (
      await postJson<{ site: SiteJson }>("/admin/sites", {
        name: "Site A",
        site_url: "https://site-a.example.com",
      })
    ).site;
    const siteB = (
      await postJson<{ site: SiteJson }>("/admin/sites", {
        name: "Site B",
        site_url: "https://site-b.example.com",
      })
    ).site;
    const tokenA = await postJson<MintJson>("/admin/tokens", {
      name: "Token for A",
      scopes: "read",
      site_id: siteA.id,
    });
    const tokenB = await postJson<MintJson>("/admin/tokens", {
      name: "Token for B",
      scopes: "read",
      site_id: siteB.id,
    });

    return { app, cookieHeader, csrfToken, siteA, siteB, tokenA, tokenB, get, getHtml, postForm };
  }

  it("server/ISC-2: isolates tokens per site", async () => {
    const { siteA, siteB, tokenA, tokenB, getHtml, get, postForm } = await setupTwoSites();
    const html = await getHtml(`/admin/sites/${siteA.slug}/tokens/?status=all`);
    expect(html).toContain("<h1>Tokens</h1>");
    expect(html).toContain(tokenA.record.name);
    expect(html).not.toContain(tokenB.record.name);
    expect(html).toContain("<title>Access tokens — Site A — Micropub CMS</title>");
    expect(html).not.toContain("All sites");
    expect(html).toContain(`name="site_id" value="${siteA.id}"`);
    expect(html).toContain(`action="/admin/sites/${siteA.slug}/tokens/"`);
    expect(html).toContain(`href="/admin/sites/${siteA.slug}/tokens/?status=active"`);

    const json = (await (
      await get(`/admin/sites/${siteB.slug}/tokens/`, "application/json")
    ).json()) as {
      site: { id: string };
      tokens: Array<{ name: string }>;
    };
    expect(json.site.id).toBe(siteB.id);
    expect(json.tokens.map((t) => t.name)).toEqual(["Token for B"]);

    const revoke = await postForm(`/admin/tokens/${tokenB.record.id}/revoke`, {});
    expect(revoke.status).toBe(303);
    const revokedHtml = await getHtml(`/admin/sites/${siteA.slug}/tokens/?status=revoked`);
    expect(revokedHtml).not.toContain(tokenB.record.name);
    expect(revokedHtml).toContain("Revoked (0)");
  });

  it("server/ISC-2: site tokens page 404s for another user's site", async () => {
    const { get, postForm } = await setupTwoSites();
    const now = new Date().toISOString();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        "INSERT INTO users (id, username, created_at, updated_at) VALUES ('bob', 'bob', ?, ?)",
      ).bind(now, now),
      testEnv.DB.prepare(
        `INSERT INTO sites (id, user_id, slug, name, site_url, is_default, created_at, updated_at)
         VALUES ('bob-site', 'bob', 'bob', 'Bob Site', 'https://bob.example.com', 1, ?, ?)`,
      ).bind(now, now),
    ]);
    const res = await get("/admin/sites/bob/tokens/");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("Bob Site");
    expect((await get("/admin/sites/bob/tokens/", "application/json")).status).toBe(404);
    const mint = await postForm("/admin/sites/bob/tokens/", {
      name: "x",
      scopes: ["read"],
      site_id: "bob-site",
    });
    expect(mint.status).toBe(404);
    const count = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS n FROM access_tokens WHERE site_id = 'bob-site'",
    ).first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("server/ISC-2: creates a token from the site page pinned to that site", async () => {
    const { siteB, postForm } = await setupTwoSites();
    const res = await postForm(`/admin/sites/${siteB.slug}/tokens/`, {
      name: "Build",
      scopes: ["read"],
      site_id: siteB.id,
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain(`href="/admin/sites/${siteB.slug}/tokens/"`);
    expect(html).toMatch(/<code id="minted-token">mp_[a-f0-9]+<\/code>/);
    const row = await testEnv.DB.prepare(
      "SELECT site_id FROM access_tokens WHERE name = 'Build'",
    ).first<{ site_id: string }>();
    expect(row?.site_id).toBe(siteB.id);
  });

  it("server/ISC-2: rejects a site page mint without a CSRF token", async () => {
    const { app, cookieHeader, siteA } = await setupTwoSites();
    const res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteA.slug}/tokens/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({ name: "No CSRF", scopes: "read" }).toString(),
      }),
      testEnv,
    );
    expect(res.status).toBe(403);
    const row = await testEnv.DB.prepare(
      "SELECT id FROM access_tokens WHERE name = 'No CSRF'",
    ).first();
    expect(row).toBeNull();
  });

  it("server/ISC-2: re-renders a custom scope set after an error", async () => {
    const { siteA, postForm } = await setupTwoSites();
    const res = await postForm(`/admin/sites/${siteA.slug}/tokens/`, {
      site_id: siteA.id,
      name: "",
      scopes: ["create", "media", "read"],
    });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("<h1>Tokens</h1>");
    expect(html).toMatch(/value="custom"[^>]*checked/);
    expect(html).toMatch(/<details[^>]*open/);
  });

  it("server/ISC-2: redirects revoke and delete back to the token's site", async () => {
    const { siteB, tokenB, postForm } = await setupTwoSites();
    const r = await postForm(`/admin/tokens/${tokenB.record.id}/revoke`, {});
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(
      `/admin/sites/${siteB.slug}/tokens/?notice=token_revoked`,
    );
    const d = await postForm(`/admin/tokens/${tokenB.record.id}/delete`, {});
    expect(d.status).toBe(303);
    expect(d.headers.get("location")).toBe(
      `/admin/sites/${siteB.slug}/tokens/?notice=token_deleted`,
    );
  });

  it("server/ISC-2: redirects revoke and delete of a token with no site to the sites list", async () => {
    const { postForm } = await setupTwoSites();
    const user = await testEnv.DB.prepare("SELECT id FROM users LIMIT 1").first<{ id: string }>();
    for (const id of ["null-1", "null-2"]) {
      await testEnv.DB.prepare(
        `INSERT INTO access_tokens (id, user_id, site_id, name, token_hash, scopes, created_at)
         VALUES (?, ?, NULL, 'old', ?, 'read', ?)`,
      )
        .bind(id, user!.id, await sha256Hex(id), new Date().toISOString())
        .run();
    }
    const r = await postForm("/admin/tokens/null-1/revoke", {});
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/admin/sites?notice=token_revoked");
    const d = await postForm("/admin/tokens/null-2/delete", {});
    expect(d.status).toBe(303);
    expect(d.headers.get("location")).toBe("/admin/sites?notice=token_deleted");
  });

  it("server/ISC-2: /admin/tokens redirects to the default site's tokens page", async () => {
    const { siteA, get } = await setupTwoSites();
    const res = await get("/admin/tokens?status=active");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/admin/sites/${siteA.slug}/tokens/?status=active`);

    const withNotice = await get("/admin/tokens?notice=token_revoked");
    expect(withNotice.headers.get("location")).toBe(
      `/admin/sites/${siteA.slug}/tokens/?notice=token_revoked`,
    );

    const json = await get("/admin/tokens", "application/json");
    expect(json.status).toBe(200);
    expect(((await json.json()) as { tokens: unknown[] }).tokens).toHaveLength(2);
  });

  it("server/ISC-2: /admin/tokens redirects to the sites list when there are no sites", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");
    const res = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      }),
      testEnv,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/admin/sites");
  });
});
