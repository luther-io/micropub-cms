import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, formatCookieHeader, parseCookieJar, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-1: built-in IndieAuth 1.1 PKCE discovery, consent, and token exchange", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  async function createSite(
    app: ReturnType<typeof createApp>,
    cookieHeader: string,
    siteUrl: string,
  ): Promise<string> {
    const adminRes = await app.fetch(
      new Request("http://localhost:8787/admin", { headers: { Cookie: cookieHeader } }),
      testEnv,
    );
    const adminCsrf = (await adminRes.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": adminCsrf,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Real Site",
          handle: (new URL(siteUrl).hostname.split(".")[0] ?? "").slice(0, 40).replace(/-+$/g, ""),
          site_url: siteUrl,
        }),
      }),
      testEnv,
    );
    return ((await siteRes.json()) as { site: { id: string } }).site.id;
  }

  async function obtainAuthCode(
    app: ReturnType<typeof createApp>,
    codeChallenge: string,
  ): Promise<{ code: string; state: string }> {
    const authParams = new URLSearchParams({
      response_type: "code",
      client_id: "https://outpost.example.test/",
      redirect_uri: "https://outpost.example.test/callback",
      state: "client-state-123",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      scope: "create update delete media read",
    });

    // Unauthenticated /auth redirects to /login?return_to=...
    const unauthAuthRes = await app.fetch(
      new Request(`http://localhost:8787/auth?${authParams.toString()}`),
      testEnv,
    );
    expect(unauthAuthRes.status).toBe(302);
    const loginLoc = unauthAuthRes.headers.get("location")!;
    expect(loginLoc).toContain("/login?return_to=");

    // Log in via GitHub OAuth preserving return_to
    const returnTo = new URL(loginLoc, "http://localhost:8787").searchParams.get("return_to")!;
    const startGitHubRes = await app.fetch(
      new Request(`http://localhost:8787/auth/github?return_to=${encodeURIComponent(returnTo)}`),
      testEnv,
    );
    const jar = parseCookieJar(startGitHubRes);
    const ghState = new URL(startGitHubRes.headers.get("location")!).searchParams.get("state")!;

    const cbRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth/github/callback?code=owner-code&state=${encodeURIComponent(ghState)}`,
        {
          headers: { Cookie: formatCookieHeader(jar) },
        },
      ),
      testEnv,
    );
    parseCookieJar(cbRes, jar);
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe(returnTo);

    const siteId = await createSite(
      app,
      formatCookieHeader(jar),
      `https://site-${crypto.randomUUID()}.example.com`,
    );

    // Fetch consent page to read hidden CSRF token
    const consentPageRes = await app.fetch(
      new Request(`http://localhost:8787${returnTo}`, {
        headers: { Cookie: formatCookieHeader(jar) },
      }),
      testEnv,
    );
    expect(consentPageRes.status).toBe(200);
    const consentHtml = await consentPageRes.text();
    const csrfMatch = consentHtml.match(/name="csrf_token"\s+value="([^"]+)"/);
    expect(csrfMatch?.[1]).toBeTruthy();

    // Approve consent
    const approveRes = await app.fetch(
      new Request("http://localhost:8787/auth", {
        method: "POST",
        headers: {
          Cookie: formatCookieHeader(jar),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfMatch![1]!,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "client-state-123",
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          scope: "create update delete media read",
          site_id: siteId,
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );

    expect(approveRes.status).toBe(302);
    const redirectUrl = new URL(approveRes.headers.get("location")!);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe("https://outpost.example.test/callback");
    expect(redirectUrl.searchParams.get("state")).toBe("client-state-123");
    expect(redirectUrl.searchParams.get("iss")).toMatch(
      /^http:\/\/localhost:8787\/sites\/[a-z0-9][a-z0-9-]*$/,
    );
    const code = redirectUrl.searchParams.get("code");
    expect(code).toBeTruthy();
    return { code: code!, state: "client-state-123" };
  }

  it("discovers IndieAuth endpoints and completes full PKCE S256 token exchange", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });

    // Discovery via well-known metadata and root Link/<link> tags
    const metaRes = await app.fetch(
      new Request("http://localhost:8787/.well-known/oauth-authorization-server"),
      testEnv,
    );
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(meta.authorization_endpoint).toBe("http://localhost:8787/auth");
    expect(meta.token_endpoint).toBe("http://localhost:8787/token");
    expect(meta.code_challenge_methods_supported).toContain("S256");

    const rootRes = await app.fetch(new Request("http://localhost:8787/"), testEnv);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("link")).toContain('rel="indieauth-metadata"');
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain('rel="micropub"');
    expect(rootHtml).toContain('rel="indieauth-metadata"');

    // Wrong code_verifier fails cleanly
    const verifier = "super-secret-pkce-verifier-string-for-s256-test";
    const challenge = await sha256Base64Url(verifier);
    const first = await obtainAuthCode(app, challenge);

    const badVerifyRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: first.code,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          code_verifier: "wrong-verifier",
        }).toString(),
      }),
      testEnv,
    );
    expect(badVerifyRes.status).toBe(400);

    // Valid code + verifier succeeds once and rejects replay
    const second = await obtainAuthCode(app, challenge);
    const exchangeBody = new URLSearchParams({
      grant_type: "authorization_code",
      code: second.code,
      client_id: "https://outpost.example.test/",
      redirect_uri: "https://outpost.example.test/callback",
      code_verifier: verifier,
    }).toString();

    const tokenRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: exchangeBody,
      }),
      testEnv,
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      scope: string;
    };
    expect(tokenJson.access_token).toMatch(/^mp_/);
    expect(tokenJson.token_type).toBe("Bearer");
    expect(tokenJson.scope).toContain("create");

    // Replaying the same authorization code must fail
    const replayRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: exchangeBody,
      }),
      testEnv,
    );
    expect(replayRes.status).toBe(400);

    // Verify minted token works on GET /token and revokes via POST /token
    const verifyRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      }),
      testEnv,
    );
    expect(verifyRes.status).toBe(200);

    const revokeRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ action: "revoke", token: tokenJson.access_token }).toString(),
      }),
      testEnv,
    );
    expect(revokeRes.status).toBe(200);

    const afterRevokeRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      }),
      testEnv,
    );
    expect(afterRevokeRes.status).toBe(401);
  });

  it("rejects cross-origin redirect_uri and ignores unverified client-supplied me", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const challenge = await sha256Base64Url("another-pkce-verifier-for-indieauth-tests");

    // Cross-origin redirect_uri is rejected with 400 before showing consent
    const crossOriginRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://trusted.example.test/",
          redirect_uri: "https://attacker.example.test/callback",
          state: "s1",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString()}`,
      ),
      testEnv,
    );
    expect(crossOriginRes.status).toBe(400);

    // Sign in and create a real Site, then pass an untrusted ?me=https://victim.example
    const startGitHubRes = await app.fetch(
      new Request("http://localhost:8787/auth/github?return_to=%2Fadmin"),
      testEnv,
    );
    const jar = parseCookieJar(startGitHubRes);
    const ghState = new URL(startGitHubRes.headers.get("location")!).searchParams.get("state")!;
    const cbRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth/github/callback?code=owner-code&state=${encodeURIComponent(ghState)}`,
        { headers: { Cookie: formatCookieHeader(jar) } },
      ),
      testEnv,
    );
    parseCookieJar(cbRes, jar);
    const cookieHeader = formatCookieHeader(jar);
    const siteId = await createSite(app, cookieHeader, "https://real-owner.example.com");

    const consentRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "s2",
          code_challenge: challenge,
          code_challenge_method: "S256",
          me: "https://victim.example.com",
        }).toString()}`,
        { headers: { Cookie: cookieHeader } },
      ),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    const consentHtml = await consentRes.text();
    const csrfToken = consentHtml.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request("http://localhost:8787/auth", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "s2",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          site_id: siteId,
          me: "https://victim.example.com",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    expect(approveRes.status).toBe(302);
    const code = new URL(approveRes.headers.get("location")!).searchParams.get("code")!;

    const tokenRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          code_verifier: "another-pkce-verifier-for-indieauth-tests",
        }).toString(),
      }),
      testEnv,
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as { me: string };
    expect(tokenJson.me).toBe("http://localhost:8787/sites/real-owner/");
  });

  it("defaults omitted IndieAuth scope to least-privilege create and sets no-store headers", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });

    // Log in to /admin
    const startGitHubRes = await app.fetch(
      new Request("http://localhost:8787/auth/github?return_to=%2Fadmin"),
      testEnv,
    );
    const jar = parseCookieJar(startGitHubRes);
    const ghState = new URL(startGitHubRes.headers.get("location")!).searchParams.get("state")!;
    const cbRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth/github/callback?code=owner-code&state=${encodeURIComponent(ghState)}`,
        { headers: { Cookie: formatCookieHeader(jar) } },
      ),
      testEnv,
    );
    parseCookieJar(cbRes, jar);
    const cookieHeader = formatCookieHeader(jar);

    const siteId = await createSite(app, cookieHeader, "https://default-scope.example.com");
    const verifier = "pkce-verifier-for-default-scope-test-12345";
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(
        `http://localhost:8787/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "default-scope",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString()}`,
        { headers: { Cookie: cookieHeader } },
      ),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    expect(consentRes.headers.get("cache-control")).toBe("no-store");
    expect(consentRes.headers.get("pragma")).toBe("no-cache");

    const consentHtml = await consentRes.text();
    expect(consentHtml).toContain("<code>create</code>");
    expect(consentHtml).not.toContain("create update delete media read");
    const csrfToken = consentHtml.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request("http://localhost:8787/auth", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfToken,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "default-scope",
          code_challenge: challenge,
          code_challenge_method: "S256",
          site_id: siteId,
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    expect(approveRes.status).toBe(302);
    const code = new URL(approveRes.headers.get("location")!).searchParams.get("code")!;

    const tokenRes = await app.fetch(
      new Request("http://localhost:8787/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          code_verifier: verifier,
        }).toString(),
      }),
      testEnv,
    );
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    expect(tokenRes.headers.get("pragma")).toBe("no-cache");
    const tokenJson = (await tokenRes.json()) as { scope: string };
    expect(tokenJson.scope).toBe("create");
  });
  describe("consent site selection", () => {
    const verifier = "pkce-verifier-for-consent-site-tests-12345";

    async function signIn(app: ReturnType<typeof createApp>): Promise<string> {
      const startRes = await app.fetch(
        new Request("http://localhost:8787/auth/github?return_to=%2Fadmin"),
        testEnv,
      );
      const jar = parseCookieJar(startRes);
      const ghState = new URL(startRes.headers.get("location")!).searchParams.get("state")!;
      const cbRes = await app.fetch(
        new Request(
          `http://localhost:8787/auth/github/callback?code=owner-code&state=${encodeURIComponent(ghState)}`,
          { headers: { Cookie: formatCookieHeader(jar) } },
        ),
        testEnv,
      );
      parseCookieJar(cbRes, jar);
      return formatCookieHeader(jar);
    }

    async function setup() {
      const app = createApp({
        githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
      });
      const cookie = await signIn(app);
      const challenge = await sha256Base64Url(verifier);

      async function getConsent(): Promise<Response> {
        return app.fetch(
          new Request(
            `http://localhost:8787/auth?${new URLSearchParams({
              response_type: "code",
              client_id: "https://outpost.example.test/",
              redirect_uri: "https://outpost.example.test/callback",
              state: "site-state",
              code_challenge: challenge,
              code_challenge_method: "S256",
              scope: "create",
            }).toString()}`,
            { headers: { Cookie: cookie } },
          ),
          testEnv,
        );
      }

      async function postConsent(fields: Record<string, string>): Promise<Response> {
        const html = await (await getConsent()).text();
        const csrf = html.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
        return app.fetch(
          new Request("http://localhost:8787/auth", {
            method: "POST",
            headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              csrf_token: csrf,
              client_id: "https://outpost.example.test/",
              redirect_uri: "https://outpost.example.test/callback",
              state: "site-state",
              code_challenge: challenge,
              code_challenge_method: "S256",
              scope: "create",
              ...fields,
            }).toString(),
          }),
          testEnv,
        );
      }

      return { app, cookie, getConsent, postConsent };
    }

    it("server/ISC-1: consent requires a site and has no All sites option", async () => {
      const { app, cookie, getConsent } = await setup();
      const siteId = await createSite(app, cookie, "https://default-site.example.com");
      const html = await (await getConsent()).text();
      expect(html).not.toContain("All sites");
      expect(html).toMatch(/<select[^>]*name="site_id"[^>]*required/);
      expect(html).toContain(`value="${siteId}" selected`);
    });

    it("server/ISC-1: approving without a site is rejected", async () => {
      const { app, cookie, postConsent } = await setup();
      await createSite(app, cookie, "https://default-site.example.com");
      const res = await postConsent({ decision: "approve", site_id: "" });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("Choose a site to authorize");
    });

    it("server/ISC-1: rejects a site the user does not own", async () => {
      const { app, cookie, postConsent } = await setup();
      await createSite(app, cookie, "https://default-site.example.com");
      const now = new Date().toISOString();
      await testEnv.DB.prepare(
        "INSERT INTO users (id, username, created_at, updated_at) VALUES ('other-user', 'other', ?, ?)",
      )
        .bind(now, now)
        .run();
      await testEnv.DB.prepare(
        `INSERT INTO sites (id, user_id, slug, name, site_url, is_default, created_at, updated_at)
         VALUES ('other-site', 'other-user', 'other', 'Other', 'https://other.example.com', 1, ?, ?)`,
      )
        .bind(now, now)
        .run();
      const res = await postConsent({ decision: "approve", site_id: "other-site" });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("Invalid site selection");
    });

    it("server/ISC-1: with no sites, consent blocks approval but Deny still works", async () => {
      const { getConsent, postConsent } = await setup();
      const html = await (await getConsent()).text();
      expect(html).toContain('href="/admin/sites"');
      expect(html).toContain("Add a site before authorizing apps.");
      expect(html).not.toMatch(/value="approve"/);
      expect(html).toMatch(/value="deny"/);

      const approve = await postConsent({ decision: "approve", site_id: "" });
      expect(approve.status).toBe(400);
      const deny = await postConsent({ decision: "deny" });
      expect(deny.status).toBe(302);
      expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe(
        "access_denied",
      );
    });

    it("server/ISC-1: the issued token is pinned to the chosen site", async () => {
      const { app, cookie, postConsent } = await setup();
      await createSite(app, cookie, "https://site-a.example.com");
      const siteB = await createSite(app, cookie, "https://site-b.example.com");
      const res = await postConsent({ decision: "approve", site_id: siteB });
      expect(res.status).toBe(302);
      const code = new URL(res.headers.get("location")!).searchParams.get("code")!;
      const tokenRes = await app.fetch(
        new Request("http://localhost:8787/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: "https://outpost.example.test/",
            redirect_uri: "https://outpost.example.test/callback",
            code_verifier: verifier,
          }).toString(),
        }),
        testEnv,
      );
      expect(tokenRes.status).toBe(200);
      const tokenBody = (await tokenRes.json()) as { me: string };
      expect(tokenBody.me).toBe("http://localhost:8787/sites/site-b/");
      const row = await testEnv.DB.prepare("SELECT site_id FROM access_tokens").first<{
        site_id: string;
      }>();
      expect(row?.site_id).toBe(siteB);
    });
  });
});
