import { env, withEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import {
  createMockGitHubClient,
  formatCookieHeader,
  loginViaMockGitHub,
  parseCookieJar,
  resetDb,
} from "./helpers";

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
      new Request("http://localhost:8787/admin/sites", { headers: { Cookie: cookieHeader } }),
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
      scope: "create update delete media read draft",
    });

    const { cookieHeader } = await loginViaMockGitHub(app, testEnv);
    const handle = `site-${crypto.randomUUID().slice(0, 12)}`;
    const siteId = await createSite(app, cookieHeader, `https://${handle}.example.com`);
    authParams.set("me", `http://localhost:8787/sites/${handle}/`);
    const authPath = "/auth";

    // Unauthenticated Site authorization redirects to /login
    const unauthAuthRes = await app.fetch(
      new Request(`http://localhost:8787${authPath}?${authParams}`),
      testEnv,
    );
    expect(unauthAuthRes.status).toBe(302);
    expect(unauthAuthRes.headers.get("location")).toBe("/login");

    // Log in via GitHub OAuth and return to the authorization request
    const returnTo = `${authPath}?${authParams}`;
    const startGitHubRes = await app.fetch(
      new Request("http://localhost:8787/auth/github", {
        headers: { Cookie: formatCookieHeader(parseCookieJar(unauthAuthRes)) },
      }),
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
      new Request(`http://localhost:8787${authPath}`, {
        method: "POST",
        headers: {
          Cookie: formatCookieHeader(jar),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrfMatch![1]!,
          site_id: siteId,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "client-state-123",
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          scope: "create update delete media read draft",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );

    expect(approveRes.status).toBe(302);
    const redirectUrl = new URL(approveRes.headers.get("location")!);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe("https://outpost.example.test/callback");
    expect(redirectUrl.searchParams.get("state")).toBe("client-state-123");
    expect(redirectUrl.searchParams.get("iss")).toBe("http://localhost:8787");
    const code = redirectUrl.searchParams.get("code");
    expect(code).toBeTruthy();
    return { code: code!, state: "client-state-123" };
  }

  it("completes PKCE S256 token exchange, rejects replay, and supports revocation", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });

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
    expect(tokenJson.scope.split(" ")).toContain("draft");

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

  it("rejects cross-origin redirect_uri and ignores a substituted me on approval", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const challenge = await sha256Base64Url("another-pkce-verifier-for-indieauth-tests");
    const { cookieHeader: ownerCookie } = await loginViaMockGitHub(app, testEnv);
    await createSite(app, ownerCookie, "https://real-owner.example.com");

    // Cross-origin redirect_uri is rejected with 400 before showing consent
    const crossOriginRes = await app.fetch(
      new Request(
        `http://localhost:8787/sites/real-owner/auth?${new URLSearchParams({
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

    // Sign in for the owner's Site and substitute an unrelated me on approval.
    const startGitHubRes = await app.fetch(
      new Request("http://localhost:8787/auth/github"),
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

    const consentRes = await app.fetch(
      new Request(
        `http://localhost:8787/sites/real-owner/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "s2",
          code_challenge: challenge,
          code_challenge_method: "S256",
          me: "http://localhost:8787/sites/real-owner/",
        }).toString()}`,
        { headers: { Cookie: cookieHeader } },
      ),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    const consentHtml = await consentRes.text();
    const csrfToken = consentHtml.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request("http://localhost:8787/sites/real-owner/auth", {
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
          scope: "read",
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
    expect(tokenJson.me).toMatch(/^http:\/\/localhost:8787\/profiles\/[a-f0-9]{32}\/$/);
  });

  it("admin-ui/ISC-15 shows deployment details on signed-in consent without account actions", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv);
    await createSite(app, cookieHeader, "https://footer.example.com");
    const query = new URLSearchParams({
      response_type: "code",
      client_id: "https://outpost.example.test/",
      redirect_uri: "https://outpost.example.test/callback",
      state: "footer",
      code_challenge: await sha256Base64Url("pkce-verifier-for-footer-consent-page-test-12345"),
      code_challenge_method: "S256",
    });
    await withEnv(
      { ...testEnv, CMS_BUILD: { repository: "example/cms", revision: "v1.2.3" } },
      async () => {
        const res = await app.fetch(
          new Request(`http://localhost:8787/sites/footer/auth?${query}`, {
            headers: { Cookie: cookieHeader },
          }),
          testEnv,
        );
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("example/cms/releases/tag/v1.2.3");
        expect(html).not.toContain('action="/admin/logout"');
      },
    );
  });

  it("defaults omitted IndieAuth scope to read and sets no-store headers", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });

    // Log in to /admin
    const startGitHubRes = await app.fetch(
      new Request("http://localhost:8787/auth/github"),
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

    await createSite(app, cookieHeader, "https://default-scope.example.com");
    const verifier = "pkce-verifier-for-default-scope-test-12345";
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(
        `http://localhost:8787/sites/default-scope/auth?${new URLSearchParams({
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
    expect(consentHtml).toMatch(/name="scope" value="read"[^>]*checked/);
    const csrfToken = consentHtml.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request("http://localhost:8787/sites/default-scope/auth", {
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
          scope: "read",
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
    expect(tokenJson.scope).toBe("read");
  });
  describe("Site consent", () => {
    const verifier = "pkce-verifier-for-consent-site-tests-12345";

    async function signIn(app: ReturnType<typeof createApp>): Promise<string> {
      const startRes = await app.fetch(new Request("http://localhost:8787/auth/github"), testEnv);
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

      async function getConsent(handle: string): Promise<Response> {
        return app.fetch(
          new Request(
            `http://localhost:8787/sites/${handle}/auth?${new URLSearchParams({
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

      async function postConsent(
        handle: string,
        fields: Record<string, string>,
      ): Promise<Response> {
        const html = await (await getConsent(handle)).text();
        const csrf = html.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
        return app.fetch(
          new Request(`http://localhost:8787/sites/${handle}/auth`, {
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

    it("server/ISC-1: denial returns access_denied without issuing a code", async () => {
      const { app, cookie, postConsent } = await setup();
      await createSite(app, cookie, "https://default-site.example.com");
      const deny = await postConsent("default-site", { decision: "deny" });
      expect(deny.status).toBe(302);
      expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe(
        "access_denied",
      );
    });

    it("server/ISC-1: the issued token is pinned to the chosen site", async () => {
      const { app, cookie, postConsent } = await setup();
      const siteA = await createSite(app, cookie, "https://site-a.example.com");
      const siteB = await createSite(app, cookie, "https://site-b.example.com");
      const tampered = await postConsent("site-b", { decision: "approve", site_id: siteA });
      expect(tampered.status).toBe(400);
      const res = await postConsent("site-b", { decision: "approve" });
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
      expect(tokenBody.me).toMatch(/^http:\/\/localhost:8787\/profiles\/[a-f0-9]{32}\/$/);
      const row = await testEnv.DB.prepare("SELECT site_id FROM access_tokens").first<{
        site_id: string;
      }>();
      expect(row?.site_id).toBe(siteB);
    });
  });
});
