import { env, withEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../package.json";
import { createApp } from "../src/app";
import type { GitHubOAuthClient } from "../src/auth/github";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import {
  isHttpUrl,
  normalizeHttpUrl,
  normalizeOptionalHttpUrl,
  parseHttpUrl,
} from "../src/http-url";
import { nextMonotonicTimestamp } from "../src/posts/types";
import { deriveHandle } from "../src/sites/handle";
import {
  ConfirmDialog,
  ConfirmTriggerButton,
  AccessPicker,
  PageShell,
  READ_WRITE_SCOPES,
  accessLevelFor,
  renderDocument,
} from "../src/ui";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("Issue #15: shared URL/slug/post helpers and request-scoped repositories", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("strips diacritics in deriveHandle and normalizes HTTP URLs consistently", () => {
    expect(deriveHandle("Café Journal")).toBe("cafe-journal");
    expect(deriveHandle("My Lovely Garden!")).toBe("my-lovely-garden");

    expect(parseHttpUrl("https://example.com/path")?.hostname).toBe("example.com");
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(isHttpUrl("http://localhost:8787")).toBe(true);
    expect(isHttpUrl("ftp://example.com")).toBe(false);

    expect(normalizeHttpUrl("https://example.com/blog/", { stripTrailingSlash: true })).toBe(
      "https://example.com/blog",
    );
    expect(normalizeOptionalHttpUrl("https://hooks.example.com/deploy/?token=abc", false)).toBe(
      "https://hooks.example.com/deploy/?token=abc",
    );
    expect(normalizeOptionalHttpUrl("   ", true)).toBeNull();

    const futureIso = new Date(Date.now() + 60_000).toISOString();
    expect(Date.parse(nextMonotonicTimestamp(futureIso))).toBeGreaterThan(Date.parse(futureIso));
  });

  it("supports overriding request-scoped repositories via AppDeps.createRepos", async () => {
    let customRepoCalled = false;
    const app = createApp({
      createRepos: () => ({
        users: {
          async countUsers() {
            return 0;
          },
          async getOrCreateProfileId() {
            throw new Error("not used");
          },
          async hasProfile() {
            return false;
          },
          async findById() {
            return null;
          },
          async findByIdentity() {
            customRepoCalled = true;
            return null;
          },
          async createUserWithIdentity() {
            throw new Error("not used");
          },
          async createInitialUserWithIdentity() {
            return null;
          },
          async listUsersWithStats() {
            return [];
          },
          async ensureSuperAdmin() {},
        },
      }),
      githubClient: createMockGitHubClient({
        "owner-code": { id: "1001", login: "owner" },
      }),
    });

    const res = await loginViaMockGitHub(app, testEnv, "owner-code");
    expect(customRepoCalled).toBe(true);
    expect(res.status).toBe(403);
  });
});

describe("Issue #16: hono/jsx shell, light/dark CSS tokens, and HTML form errors", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("renders GET / and GET /login inside PageShell with dark-mode meta and allowlisted notices", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({
        "owner-code": { id: "1001", login: "owner" },
      }),
    });

    const rootRes = await app.fetch(new Request("http://localhost:8787/"), testEnv);
    expect(rootRes.status).toBe(200);
    const rootHtml = await rootRes.text();
    expect(rootHtml).toMatch(/^<!doctype html>/i);
    expect(rootHtml).toContain('<meta name="viewport"');
    expect(rootHtml).toContain('<meta name="color-scheme" content="light"');
    expect(rootHtml).toContain('localStorage.getItem("color-scheme")');
    expect(rootHtml).toContain('class="topbar"');
    expect(rootHtml).toContain("data-theme-toggle");
    expect(rootHtml).toContain('href="#main"');
    expect(rootHtml).toContain('<main id="main"');
    expect(rootHtml).toContain('class="main-centered"');
    expect(rootHtml).toContain("Connect a Micropub app");

    const loginRes = await app.fetch(
      new Request("http://localhost:8787/login", {
        headers: { Cookie: "mpub_notice=notice%3Dlogged_out" },
      }),
      testEnv,
    );
    expect(loginRes.status).toBe(200);
    const loginHtml = await loginRes.text();
    expect(loginHtml).toContain("Sign in with GitHub");
    expect(loginHtml).toContain("Signed out of this session.");
    expect(loginRes.headers.get("set-cookie")).toMatch(/mpub_notice=;.*Max-Age=0/);
    expect(loginHtml).toContain('role="status"');

    const ignoredNoticeRes = await app.fetch(
      new Request("http://localhost:8787/login", {
        headers: { Cookie: "mpub_notice=notice%3Dinjected%253Cscript%253E" },
      }),
      testEnv,
    );
    const ignoredNoticeHtml = await ignoredNoticeRes.text();
    expect(ignoredNoticeHtml).not.toContain("injected<script>");
    expect(ignoredNoticeHtml).not.toContain('banner-info"');
  });

  it("admin-ui/ISC-15 shows the release publicly and keeps the link and upload time in Admin", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");
    const timestamp = "2026-12-15T12:00:00.000Z";
    await withEnv(
      {
        ...testEnv,
        CMS_BUILD: { repository: "example/cms", revision: "v1.2.3", environment: "production" },
        CF_VERSION_METADATA: { timestamp, id: "internal-version-id", tag: "" },
      },
      async () => {
        const page = async (path: string, cookie = "") => {
          const response = await app.fetch(
            new Request(`http://localhost:8787${path}`, { headers: { Cookie: cookie } }),
            testEnv,
          );
          expect(response.status).toBe(200);
          return response.text();
        };
        const html = await page("/admin/sites", cookieHeader);
        const footer = html.split('<footer class="site-footer">')[1]?.split("</footer>")[0];
        expect(footer).toContain('href="https://github.com/example/cms/releases/tag/v1.2.3"');
        expect(footer).toContain(">v1.2.3</a>");
        expect(footer).not.toContain("Staging");
        expect(footer).toContain(`datetime="${timestamp}"`);
        expect(footer).toContain("15 Dec 2026 12:00:00 GMT");
        expect(footer).not.toContain("/commit/");
        expect(html).not.toContain("internal-version-id");
        for (const path of ["/", "/login"]) {
          const body = await page(path);
          expect(body.split('<footer class="site-footer">')[1]).toContain(
            '<span data-revision="v1.2.3">v1.2.3</span>',
          );
          expect(body).not.toContain("Staging");
          expect(body).not.toContain("example/cms");
          expect(body).not.toContain(timestamp);
          expect(body).not.toContain("internal-version-id");
        }
        expect(JSON.parse(await page("/health"))).toEqual({ status: "ok" });
      },
    );
  });

  it("cicd/ISC-40 shows the same staging build before and after sign-in", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");
    for (const revision of ["a".repeat(40), "b".repeat(40)]) {
      await withEnv(
        { ...testEnv, CMS_BUILD: { repository: "example/cms", revision, environment: "staging" } },
        async () => {
          const admin = await app.fetch(
            new Request("http://localhost:8787/admin/sites", { headers: { Cookie: cookieHeader } }),
            testEnv,
          );
          const footer = (await admin.text())
            .split('<footer class="site-footer">')[1]
            ?.split("</footer>")[0];
          expect(footer).toContain(
            `>Staging</strong> <a href="https://github.com/example/cms/commit/${revision}"`,
          );
          expect(footer).toContain(`>v${version}+${revision.slice(0, 7)}</a>`);
          for (const path of ["/", "/login"]) {
            const page = await app.fetch(new Request(`http://localhost:8787${path}`), testEnv);
            const html = await page.text();
            expect(html.split('<footer class="site-footer">')[1]).toContain(
              `>Staging</strong> <span data-revision="${revision}">v${version}+${revision.slice(0, 7)}</span>`,
            );
            expect(html).not.toContain("example/cms");
          }
        },
      );
    }
  });

  it("shows the package version when running without deployment metadata", () => {
    const html = renderDocument(<PageShell title="Local" />);
    expect(html).toContain(`Micropub CMS v${version}`);
    expect(html).not.toContain("data-revision=");
  });

  it("admin-ui/ISC-15 identifies manual deployments by package version and verified commit", () => {
    const revision = "abc1234" + "0".repeat(33);
    withEnv({ CMS_BUILD: { repository: "example/cms", revision } }, () => {
      const html = renderDocument(<PageShell title="Posts" showNav csrfToken="csrf-123" />);
      expect(html).not.toContain("/releases/tag/");
      expect(html).not.toContain("Staging");
      expect(html).toContain(`href="https://github.com/example/cms/commit/${revision}"`);
      expect(html).toContain(`>v${version}+abc1234</a>`);
      expect(html).not.toContain("<time data-deployed");
    });
  });

  it("renders friendly HTML recovery pages for OAuth errors and browser form errors while keeping JSON for API callers", async () => {
    const failingGitHubClient: GitHubOAuthClient = {
      buildAuthorizeUrl: ({ clientId, redirectUri, state }) =>
        `https://github.example.test/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&state=${state}`,
      async exchangeCodeForUser() {
        throw new Error("internal upstream secret details");
      },
    };
    const appWithOAuthFailure = createApp({ githubClient: failingGitHubClient });

    const startRes = await appWithOAuthFailure.fetch(
      new Request("http://localhost:8787/auth/github"),
      testEnv,
    );
    const state = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
    const setCookie = startRes.headers.get("set-cookie") ?? "";
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const oauthErrRes = await appWithOAuthFailure.fetch(
      new Request(
        `http://localhost:8787/auth/github/callback?code=bad&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: setCookie.split(";")[0]! } },
      ),
      testEnv,
    );
    expect(errorLog.mock.calls).toEqual([["GitHub OAuth exchange failed"]]);
    errorLog.mockRestore();
    expect(oauthErrRes.status).toBe(401);
    const oauthErrHtml = await oauthErrRes.text();
    expect(oauthErrHtml).toContain('href="/login"');
    expect(oauthErrHtml).not.toContain("internal upstream secret details");

    const app = createApp({
      githubClient: createMockGitHubClient({
        "owner-code": { id: "1001", login: "owner" },
      }),
    });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    // Browser form submission error on POST /admin/sites/:id returns HTML instead of JSON
    const siteFormErrRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites/missing-site/", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ csrf_token: csrfToken, name: "Edited" }).toString(),
      }),
      testEnv,
    );
    expect(siteFormErrRes.status).toBe(404);
    expect(siteFormErrRes.headers.get("content-type")).toContain("text/html");
    const siteFormErrHtml = await siteFormErrRes.text();
    expect(siteFormErrHtml).toContain("Site not found");
    expect(siteFormErrHtml).toContain('href="/admin/sites"');

    // Browser form submission error on POST /admin/tokens returns HTML instead of JSON
    const tokenFormErrRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          name: "Bad Scope",
          scopes: "bogus",
        }).toString(),
      }),
      testEnv,
    );
    expect(tokenFormErrRes.status).toBe(400);
    expect(tokenFormErrRes.headers.get("content-type")).toContain("text/html");
    const tokenFormErrHtml = await tokenFormErrRes.text();
    expect(tokenFormErrHtml).toContain("Unsupported scope(s): bogus");
    expect(tokenFormErrHtml).toContain('href="/admin/sites"');

    // JSON callers continue receiving JSON
    const tokenJsonErrRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Bad Scope", scopes: "bogus" }),
      }),
      testEnv,
    );
    expect(tokenJsonErrRes.status).toBe(400);
    expect(tokenJsonErrRes.headers.get("content-type")).toContain("application/json");

    // Browser GET /auth with invalid PKCE params returns HTML error page
    const authErrRes = await app.fetch(
      new Request("http://localhost:8787/auth?response_type=code"),
      testEnv,
    );
    expect(authErrRes.status).toBe(400);
    expect(authErrRes.headers.get("content-type")).toContain("text/html");
    expect(await authErrRes.text()).toContain("Invalid authorization request");
  });

  it("renders PageShell nav, AccessPicker, and native ConfirmDialog without redundant modal ARIA", () => {
    const rendered = String(
      renderDocument(
        <PageShell
          title="Sites — Micropub CMS"
          showNav
          activeNav="sites"
          csrfToken="csrf-123"
          notice={{ tone: "success", text: "Site created." }}
        >
          <AccessPicker idPrefix="mint" name="scopes" selectedScopes={["create", "read"]} />
          <ConfirmTriggerButton dialogId="del-1" label="Delete Site" />
          <ConfirmDialog
            id="del-1"
            title="Delete Main Blog?"
            description="Removes this site."
            action="/admin/sites/1/delete"
            csrfToken="csrf-123"
            confirmLabel="Delete Site"
          />
        </PageShell>,
      ),
    );

    expect(rendered).toContain('class="main-wide"');
    expect(rendered).toContain('class="nav-tabs"');
    expect(rendered).toContain('aria-current="page"');
    expect(rendered).toContain('action="/admin/logout"');
    expect(rendered).toContain('<footer class="site-footer">');
    expect(rendered.split('<footer class="site-footer">')[1]).toContain("data-theme-toggle");
    expect(rendered.split("</header>")[0]).not.toContain("data-theme-toggle");
    expect(rendered).toContain('for="mint-scope-create"');
    expect(rendered).toContain('id="mint-scope-create"');
    // The flex summary keeps a visible disclosure marker that turns when open.
    expect(rendered).toMatch(/\.scope-details > summary::before \{\s*content: "▸";/);
    expect(rendered).toContain(".scope-details[open] > summary::before {");
    expect(rendered).toContain('command="show-modal"');
    expect(rendered).toContain('commandfor="del-1"');
    expect(rendered).toContain('<dialog id="del-1" aria-labelledby="del-1-title">');
    expect(rendered).not.toContain('role="dialog"');
    expect(rendered).not.toContain("aria-modal");
    expect(rendered).toContain('aria-live="polite"');
  });
});

describe("Sites, site editing, tokens, and IndieAuth consent views", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("admin-ui/ISC-5: shows Site actions and account controls on the Sites landing page", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Main Site", site_url: "https://site.example.com" }),
      }),
      testEnv,
    );

    const sitesHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          headers: { Cookie: cookieHeader },
        }),
        testEnv,
      )
    ).text();

    expect(sitesHtml).toContain("<h1>Sites</h1>");
    expect(sitesHtml).toContain("Main Site");
    for (const section of ["posts", "media", "tokens", "edit"]) {
      expect(sitesHtml).toContain(`href="/admin/sites/main-site/${section}/"`);
    }
    expect(sitesHtml).not.toContain("Active access tokens");
    expect(sitesHtml).not.toContain("Delete site");
    expect(sitesHtml).toContain('action="/admin/logout"');
    expect(sitesHtml).toContain('action="/admin/logout-all"');
    expect(sitesHtml).toContain("IndieAuth endpoint");
    expect(sitesHtml).toContain("http://localhost:8787/sites/main-site/");
    expect(sitesHtml).toContain("CMS base URL");
    expect(sitesHtml).not.toContain("Content endpoint");
    expect(sitesHtml).not.toContain("Micropub endpoint");
    expect(sitesHtml).not.toContain('<a href="/admin/sites/main-site/">');
    expect(sitesHtml).toContain("Public URL");
    expect(sitesHtml).toContain('href="https://site.example.com"');
    expect(sitesHtml).toContain("MPCMS_SITE for the Astro loader");
    expect(sitesHtml).toContain("MPCMS_URL for the Astro loader");
  });

  it("preserves the Add site form and its validation errors on the Sites page", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const invalidCreate = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "text/html",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          name: "Draft Preserved Name",
          site_url: "ftp://invalid.example.com",
        }).toString(),
      }),
      testEnv,
    );
    expect(invalidCreate.status).toBe(400);
    const invalidHtml = await invalidCreate.text();
    expect(invalidHtml).toContain("Draft Preserved Name");
    expect(invalidHtml).toContain("ftp://invalid.example.com");
    expect(invalidHtml).toContain("Deploy hook URL (optional)");

    await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Docs Site", site_url: "https://docs.example.com" }),
      }),
      testEnv,
    );

    const sitesHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          headers: { Cookie: `${cookieHeader}; mpub_notice=notice%3Dsite_created` },
        }),
        testEnv,
      )
    ).text();
    expect(sitesHtml).toContain("Site created.");
    expect(sitesHtml).toContain('<details id="add-site"');
    expect(sitesHtml).toContain('href="/admin/sites/docs-site/edit/"');
  });

  it("admin-ui/ISC-7, admin-ui/ISC-8, admin-ui/ISC-9: lists tokens, reopens creation on validation errors, and confirms revoke and delete", async () => {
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
    const { id: siteId, slug: siteSlug } = (
      (await siteRes.json()) as { site: { id: string; slug: string } }
    ).site;

    const badMintRes = await app.fetch(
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
          name: "Preserved Token Name",
          scopes: "bogus",
        }).toString(),
      }),
      testEnv,
    );
    expect(badMintRes.status).toBe(400);
    const badMintHtml = await badMintRes.text();
    expect(badMintHtml).toContain("Preserved Token Name");
    expect(badMintHtml).toContain("Unsupported scope(s)");
    expect(badMintHtml).toContain("data-access-picker");
    expect(badMintHtml).toMatch(/<dialog id="mint-token"[^>]* open/);

    const mintedRes = await app.fetch(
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
          name: "CLI Consumer",
          scopes: "read",
        }).toString(),
      }),
      testEnv,
    );
    expect(mintedRes.status).toBe(201);
    const mintedHtml = await mintedRes.text();
    expect(mintedHtml).toContain("Access token created");
    expect(mintedHtml).toContain("CLI Consumer");
    expect(mintedHtml).toContain("creates another token; this one stays active");
    expect(mintedHtml).toContain("dirtyForms=new Set()");
    expect(mintedHtml).not.toContain("offsetWidth");

    const activeFilterHtml = await (
      await app.fetch(
        new Request(`http://localhost:8787/admin/sites/${siteSlug}/tokens/active/`, {
          headers: { Cookie: cookieHeader },
        }),
        testEnv,
      )
    ).text();
    expect(activeFilterHtml).toContain(`href="/admin/sites/${siteSlug}/tokens/active/"`);
    expect(activeFilterHtml).toContain("Revoke CLI Consumer?");
    expect(activeFilterHtml).toContain("Delete CLI Consumer?");
    expect(activeFilterHtml).toContain('value="read-only" checked');
    expect(activeFilterHtml.indexOf("Revoke CLI Consumer?")).toBeLessThan(
      activeFilterHtml.indexOf('<dialog id="mint-token"'),
    );
  });

  it("renders Site consent with editable scope checkboxes and supports custom approval", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken: adminCsrf } = await loginViaMockGitHub(
      app,
      testEnv,
      "owner-code",
    );

    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": adminCsrf,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Quill Site", site_url: "https://quill-site.example.com" }),
      }),
      testEnv,
    );
    expect(siteRes.status).toBe(201);
    const authUrl = "http://localhost:8787/sites/quill-site/auth";
    const challenge = await sha256Base64Url("consent-pkce-verifier-string-123456");
    const authRes = await app.fetch(
      new Request(
        `${authUrl}?${new URLSearchParams({
          response_type: "code",
          client_id: "https://quill.example.test/",
          redirect_uri: "https://quill.example.test/auth/callback",
          state: "s1",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create media",
        }).toString()}`,
        { headers: { Cookie: cookieHeader } },
      ),
      testEnv,
    );
    expect(authRes.status).toBe(200);
    const html = await authRes.text();
    expect(html).toContain("quill.example.test");
    expect(html).toContain("Quill Site");
    expect(html).toContain('value="approve"');
    expect(html).toContain('id="consent-scope-create"');

    const csrfToken = html.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const params = new URLSearchParams({
      csrf_token: csrfToken,
      scope_submitted: "1",
      client_id: "https://quill.example.test/",
      redirect_uri: "https://quill.example.test/auth/callback",
      state: "s1",
      code_challenge: challenge,
      code_challenge_method: "S256",
      decision: "approve",
    });
    params.append("scope", "create");
    params.append("scope", "media");

    const approveRes = await app.fetch(
      new Request(authUrl, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
      }),
      testEnv,
    );
    expect(approveRes.status).toBe(302);
    expect(approveRes.headers.get("location")).toContain("code=");

    const emptyParams = new URLSearchParams({
      csrf_token: csrfToken,
      scope_submitted: "1",
      client_id: "https://quill.example.test/",
      redirect_uri: "https://quill.example.test/auth/callback",
      state: "s1",
      code_challenge: challenge,
      code_challenge_method: "S256",
      decision: "approve",
    });
    const emptyScopeRes = await app.fetch(
      new Request(authUrl, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: emptyParams.toString(),
      }),
      testEnv,
    );
    expect(emptyScopeRes.status).toBe(400);
  });

  it("accessLevelFor maps scope sets to levels", () => {
    expect(accessLevelFor(["read"])).toBe("read-only");
    expect(accessLevelFor(["draft", "read", "media", "delete", "update", "create"])).toBe(
      "read-write",
    );
    expect(accessLevelFor(["create", "media", "read"])).toBe("custom");
    expect(accessLevelFor([])).toBe("custom");
  });

  it("AccessPicker defaults to read-write with details collapsed and Custom hidden", () => {
    const html = String(
      <AccessPicker idPrefix="token" name="scopes" selectedScopes={READ_WRITE_SCOPES} />,
    );
    expect(html).toMatch(/value="read-write"[^>]*checked/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toMatch(/class="access-level"[^>]*hidden[^>]*>[\s\S]*value="custom"/);
    expect(html.match(/name="scopes"[^>]*checked/g)).toHaveLength(6);
    expect(html).not.toContain("data-scope-preset");
    expect(html).not.toMatch(
      /<label[^>]*class="access-level"[^>]*hidden[^>]*>\s*<input[^>]*value="read-(only|write)"/,
    );
    expect(html).not.toMatch(/<input[^>]*type="radio"[^>]*name="scopes"/);
    expect(html).not.toMatch(/<input[^>]*name="scopes"[^>]*type="radio"/);
    expect(html).toContain("Read posts and settings. For site builds.");
    expect(html).toContain("Create, edit, delete and upload. For writing apps.");
  });

  it("AccessPicker re-renders a custom scope set", () => {
    const html = String(
      <AccessPicker idPrefix="token" name="scopes" selectedScopes={["create", "media", "read"]} />,
    );
    expect(html).toMatch(/value="custom"[^>]*checked/);
    expect(html).toMatch(/<details[^>]*open/);
    expect(html.match(/name="scopes"[^>]*checked/g)).toHaveLength(3);
  });
});
