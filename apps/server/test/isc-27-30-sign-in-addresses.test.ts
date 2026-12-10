import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

const authParams = (challenge: string, state = "site-state") =>
  new URLSearchParams({
    response_type: "code",
    client_id: "https://outpost.example.test/",
    redirect_uri: "https://outpost.example.test/callback",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "create read",
  }).toString();

describe("per-Site sign-in addresses", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("server/ISC-31: the bare CMS does not advertise discovery", async () => {
    const app = createApp();
    const root = await app.fetch(new Request(`${BASE}/`), testEnv);
    expect(root.status).toBe(200);
    expect(root.headers.get("link")).toBeNull();
    expect(await root.text()).not.toMatch(/rel="(?:indieauth-metadata|micropub)"/);
    const metadata = await app.fetch(
      new Request(`${BASE}/.well-known/oauth-authorization-server`),
      testEnv,
    );
    expect(metadata.status).toBe(404);
  });

  it("server/ISC-32: the home and legacy authorization pages link to Site sign-in guidance", async () => {
    const app = createApp();
    for (const [path, status] of [
      ["/", 200],
      ["/auth", 400],
    ] as const) {
      const res = await app.fetch(new Request(`${BASE}${path}`), testEnv);
      expect(res.status).toBe(status);
      const html = await res.text();
      expect(html).toContain("Sign in to the CMS.");
      expect(html).toContain("Open Edit site details");
      expect(html).toContain("Enter that address in your app");
      expect(html).toMatch(/href="\/admin"[^>]*>Sign in to the CMS/);
    }
    const retiredPost = await app.fetch(new Request(`${BASE}/auth`, { method: "POST" }), testEnv);
    expect(retiredPost.status).toBe(400);
  });

  const setup = async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    const createRes = await app.fetch(
      new Request(`${BASE}/admin/sites`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "X-CSRF-Token": owner.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Garden",
          handle: "garden",
          site_url: "https://garden.example.com",
        }),
      }),
      testEnv,
    );
    expect(createRes.status).toBe(201);
    const site = ((await createRes.json()) as { site: { id: string } }).site;
    return { app, owner, site };
  };

  it("server/ISC-27: the sign-in address page is noindex and advertises discovery links", async () => {
    const { app } = await setup();
    const res = await app.fetch(new Request(`${BASE}/sites/garden/`), testEnv);
    expect(res.status).toBe(200);
    const link = res.headers.get("link") ?? "";
    expect(link).toContain('rel="indieauth-metadata"');
    expect(link).toContain('rel="micropub"');
    const html = await res.text();
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).toContain("Garden");
    expect(html).toContain('href="https://garden.example.com"');
    expect(html).toContain('rel="indieauth-metadata"');
    expect(html).toContain('rel="micropub"');

    const unknown = await app.fetch(new Request(`${BASE}/sites/nope/`), testEnv);
    expect(unknown.status).toBe(404);
  });

  it("server/ISC-28: per-Site metadata names the Site issuer and endpoints", async () => {
    const { app } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/sites/garden/.well-known/oauth-authorization-server`),
      testEnv,
    );
    expect(res.status).toBe(200);
    const meta = (await res.json()) as Record<string, unknown>;
    expect(meta.issuer).toBe(`${BASE}/sites/garden`);
    expect(meta.authorization_endpoint).toBe(`${BASE}/sites/garden/auth`);
    expect(meta.token_endpoint).toBe(`${BASE}/token`);
    expect(meta.code_challenge_methods_supported).toContain("S256");

    const unknown = await app.fetch(
      new Request(`${BASE}/sites/nope/.well-known/oauth-authorization-server`),
      testEnv,
    );
    expect(unknown.status).toBe(404);
  });

  it("server/ISC-27: the public profile omits a legacy URL containing credentials", async () => {
    const { app, site } = await setup();
    await testEnv.DB.prepare("UPDATE sites SET site_url = ? WHERE id = ?")
      .bind("https://fixture-user:fixture-password@garden.example.com", site.id)
      .run();

    const res = await app.fetch(new Request(`${BASE}/sites/garden/`), testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("link")).toContain('rel="indieauth-metadata"');
    const html = await res.text();
    expect(html).not.toContain("fixture-user");
    expect(html).not.toContain("fixture-password");
    expect(html).not.toContain("garden.example.com");
  });

  it("server/ISC-29: consent is locked to the Site and redirects with the Site issuer", async () => {
    const { app, owner } = await setup();
    const challenge = await sha256Base64Url("per-site-consent-verifier");
    const consentRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth?${authParams(challenge)}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    const html = await consentRes.text();
    expect(html).toContain("Garden");
    expect(html).not.toContain("<select");
    expect(html).toContain('action="/sites/garden/auth"');
    const csrf = html.match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrf,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "site-state",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    expect(approveRes.status).toBe(302);
    const location = new URL(approveRes.headers.get("location")!);
    expect(location.searchParams.get("iss")).toBe(`${BASE}/sites/garden`);
    expect(location.searchParams.get("code")).toBeTruthy();
  });

  it("server/ISC-29: a signed-in user cannot authorize a Site they do not own", async () => {
    const { app, owner } = await setup();
    const now = new Date().toISOString();
    await testEnv.DB.prepare(
      "INSERT INTO users (id, username, created_at, updated_at) VALUES ('other-user', 'other', ?, ?)",
    )
      .bind(now, now)
      .run();
    await testEnv.DB.prepare(
      `INSERT INTO sites (id, user_id, slug, name, site_url, is_default, created_at, updated_at)
       VALUES ('other-site', 'other-user', 'other-site', 'Other', 'https://other.example.com', 1, ?, ?)`,
    )
      .bind(now, now)
      .run();

    const challenge = await sha256Base64Url("not-my-site-verifier");
    const ownerConsent = await app.fetch(
      new Request(`${BASE}/sites/garden/auth?${authParams(challenge)}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    expect(ownerConsent.status).toBe(200);
    const csrf = (await ownerConsent.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const getRes = await app.fetch(
      new Request(`${BASE}/sites/other-site/auth?${authParams(challenge)}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    expect(getRes.status).toBe(404);

    const postRes = await app.fetch(
      new Request(`${BASE}/sites/other-site/auth`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          ...Object.fromEntries(new URLSearchParams(authParams(challenge))),
          decision: "approve",
          csrf_token: csrf,
        }).toString(),
      }),
      testEnv,
    );
    expect(postRes.status).toBe(400);
    expect(await postRes.text()).toContain("Invalid site selection");
  });

  it("server/ISC-29: consent defaults to read-only, not the app's requested scopes", async () => {
    const { app, owner } = await setup();
    // Request write scopes (as OutPost does); the consent must still default to read-only.
    const challenge = await sha256Base64Url("readonly-default-verifier");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: "https://outpost.example.test/",
      redirect_uri: "https://outpost.example.test/callback",
      state: "ro-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "create update delete media read",
    }).toString();
    const consentRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth?${params}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    const html = await consentRes.text();
    expect(html).toMatch(/value="read-only"[^>]*checked/);
    expect(html).not.toMatch(/value="read-write"[^>]*checked/);
    expect(html).toMatch(/name="scope" value="read"[^>]*checked/);
    expect(html).not.toMatch(/name="scope" value="create"[^>]*checked/);
  });

  it("server/ISC-30: token exchange and lookup return the exact sign-in address as me", async () => {
    const { app, owner } = await setup();
    const verifier = "per-site-token-verifier";
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth?${authParams(challenge, "me-state")}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    const csrf = (await consentRes.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const approveRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrf,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "me-state",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    const code = new URL(approveRes.headers.get("location")!).searchParams.get("code")!;

    const tokenRes = await app.fetch(
      new Request(`${BASE}/token`, {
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
    const tokenJson = (await tokenRes.json()) as { access_token: string; me: string };
    expect(tokenJson.me).toBe(`${BASE}/sites/garden/`);

    const lookupRes = await app.fetch(
      new Request(`${BASE}/token`, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      }),
      testEnv,
    );
    expect(lookupRes.status).toBe(200);
    expect(((await lookupRes.json()) as { me: string }).me).toBe(`${BASE}/sites/garden/`);
  });

  it("server/ISC-38: content URLs use the published site URL, never the sign-in address", async () => {
    const { app, owner } = await setup();
    const verifier = "published-url-verifier";
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth?${authParams(challenge, "url-state")}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    const csrf = (await consentRes.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const approveRes = await app.fetch(
      new Request(`${BASE}/sites/garden/auth`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrf,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "url-state",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    const code = new URL(approveRes.headers.get("location")!).searchParams.get("code")!;
    const tokenRes = await app.fetch(
      new Request(`${BASE}/token`, {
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
    const { access_token } = (await tokenRes.json()) as { access_token: string };

    const createRes = await app.fetch(
      new Request(`${BASE}/micropub`, {
        method: "POST",
        headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: { content: ["Published alongside Markdown"], name: ["Hello"] },
        }),
      }),
      testEnv,
    );
    expect(createRes.status).toBe(201);
    const location = createRes.headers.get("location")!;
    expect(location.startsWith("https://garden.example.com/")).toBe(true);
    expect(location).not.toContain("/sites/garden");

    const configRes = await app.fetch(
      new Request(`${BASE}/micropub?q=config`, {
        headers: { Authorization: `Bearer ${access_token}` },
      }),
      testEnv,
    );
    const config = (await configRes.json()) as { destination: Array<{ uid: string }> };
    expect(config.destination[0]!.uid).toBe("https://garden.example.com");

    const sourceRes = await app.fetch(
      new Request(`${BASE}/micropub?q=source`, {
        headers: { Authorization: `Bearer ${access_token}` },
      }),
      testEnv,
    );
    const source = (await sourceRes.json()) as {
      items: Array<{ properties: { url: string[] } }>;
    };
    expect(source.items[0]!.properties.url[0]!.startsWith("https://garden.example.com/")).toBe(
      true,
    );
  });
});
