import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

type App = ReturnType<typeof createApp>;
type Auth = { cookieHeader: string; csrfToken: string };

const jsonHeaders = (auth: Auth) => ({
  Cookie: auth.cookieHeader,
  "X-CSRF-Token": auth.csrfToken,
  "Content-Type": "application/json",
  Accept: "application/json",
});

describe("server/ISC-37: renaming a Site revokes credentials granted under the old address", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  const setup = async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    return { app, owner };
  };

  const createSite = async (app: App, owner: Auth, handle: string, url: string) => {
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ name: handle, handle, site_url: url }),
      }),
      testEnv,
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { site: { id: string; slug: string } }).site;
  };

  const rename = async (app: App, owner: Auth, siteId: string, handle: string) => {
    // The URL uses the Site's current handle, which changes after each rename.
    const row = await testEnv.DB.prepare("SELECT slug FROM sites WHERE id = ?")
      .bind(siteId)
      .first<{ slug: string }>();
    return app.fetch(
      new Request(`${BASE}/admin/sites/${row!.slug}/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ handle }),
      }),
      testEnv,
    );
  };

  const mintToken = async (app: App, owner: Auth, siteId: string, name: string) => {
    const res = await app.fetch(
      new Request(`${BASE}/admin/tokens`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ name, scopes: "create read", site_id: siteId }),
      }),
      testEnv,
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { token: string }).token;
  };

  const tokenWorks = async (app: App, token: string) => {
    const res = await app.fetch(
      new Request(`${BASE}/micropub?q=config`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      testEnv,
    );
    return res.status;
  };

  const consentParams = (challenge: string, state: string) =>
    new URLSearchParams({
      response_type: "code",
      client_id: "https://outpost.example.test/",
      redirect_uri: "https://outpost.example.test/callback",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "create read",
    }).toString();

  const obtainCode = async (app: App, owner: Auth, handle: string, verifier: string) => {
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(`${BASE}/sites/${handle}/auth?${consentParams(challenge, `state-${handle}`)}`, {
        headers: { Cookie: owner.cookieHeader },
      }),
      testEnv,
    );
    expect(consentRes.status).toBe(200);
    const csrf = (await consentRes.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;
    const approveRes = await app.fetch(
      new Request(`${BASE}/sites/${handle}/auth`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: csrf,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: `state-${handle}`,
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    expect(approveRes.status).toBe(302);
    return new URL(approveRes.headers.get("location")!).searchParams.get("code")!;
  };

  const exchange = (app: App, code: string, verifier: string) =>
    app.fetch(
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

  it("server/ISC-37: a rename revokes app and Admin tokens and burns unused codes", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const adminToken = await mintToken(app, owner, garden.id, "Script");
    const appVerifier = "app-token-verifier";
    const appCode = await obtainCode(app, owner, "garden", appVerifier);
    const appTokenRes = await exchange(app, appCode, appVerifier);
    const appToken = ((await appTokenRes.json()) as { access_token: string }).access_token;
    const pendingCode = await obtainCode(app, owner, "garden", "pending-code-verifier");

    expect(await tokenWorks(app, adminToken)).toBe(200);
    expect(await tokenWorks(app, appToken)).toBe(200);

    const renameRes = await rename(app, owner, garden.id, "orchard");
    expect(renameRes.status).toBe(200);

    expect(await tokenWorks(app, adminToken)).toBe(401);
    expect(await tokenWorks(app, appToken)).toBe(401);
    expect((await exchange(app, pendingCode, "pending-code-verifier")).status).toBe(400);

    const replacement = await mintToken(app, owner, garden.id, "Replacement");
    expect(await tokenWorks(app, replacement)).toBe(200);
  });

  it("server/ISC-37: reusing a released handle never restores old credentials", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const oldToken = await mintToken(app, owner, garden.id, "Old");
    expect((await rename(app, owner, garden.id, "orchard")).status).toBe(200);
    expect(await tokenWorks(app, oldToken)).toBe(401);

    // Another Site claims the released handle.
    const other = await createSite(app, owner, "garden", "https://other.example.com");
    const otherToken = await mintToken(app, owner, other.id, "Other");
    expect(await tokenWorks(app, otherToken)).toBe(200);
    expect(await tokenWorks(app, oldToken)).toBe(401);

    // The original Site reclaims the handle after the other Site gives it up.
    await app.fetch(
      new Request(`${BASE}/admin/sites/${other.slug}/delete/`, {
        method: "POST",
        headers: jsonHeaders(owner),
      }),
      testEnv,
    );
    expect((await rename(app, owner, garden.id, "garden")).status).toBe(200);
    expect(await tokenWorks(app, oldToken)).toBe(401);
    const fresh = await mintToken(app, owner, garden.id, "Fresh");
    expect(await tokenWorks(app, fresh)).toBe(200);
  });

  it("server/ISC-37: an invalid, reserved, or taken rename keeps the handle and credentials", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    await createSite(app, owner, "pond", "https://pond.example.com");
    const token = await mintToken(app, owner, garden.id, "Keep");

    for (const badHandle of ["admin", "Garden", "pond", "-garden"]) {
      const res = await rename(app, owner, garden.id, badHandle);
      expect(res.status, badHandle).toBe(400);
    }
    const stillGarden = await app.fetch(
      new Request(`${BASE}/sites/garden/.well-known/oauth-authorization-server`),
      testEnv,
    );
    expect(stillGarden.status).toBe(200);
    expect(await tokenWorks(app, token)).toBe(200);
  });

  it("server/ISC-37: an ordinary edit leaves credentials working", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const token = await mintToken(app, owner, garden.id, "Stable");

    const nameEdit = await app.fetch(
      new Request(`${BASE}/admin/sites/${garden.slug}/`, {
        method: "POST",
        headers: jsonHeaders(owner),
        body: JSON.stringify({ name: "Garden Renamed" }),
      }),
      testEnv,
    );
    expect(nameEdit.status).toBe(200);
    expect(await tokenWorks(app, token)).toBe(200);

    const sameHandle = await rename(app, owner, garden.id, "garden");
    expect(sameHandle.status).toBe(200);
    expect(await tokenWorks(app, token)).toBe(200);
  });

  it("server/ISC-37: renaming one Site leaves other Sites' credentials valid", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const pond = await createSite(app, owner, "pond", "https://pond.example.com");
    const gardenToken = await mintToken(app, owner, garden.id, "Garden");
    const pondToken = await mintToken(app, owner, pond.id, "Pond");

    expect((await rename(app, owner, garden.id, "orchard")).status).toBe(200);
    expect(await tokenWorks(app, gardenToken)).toBe(401);
    expect(await tokenWorks(app, pondToken)).toBe(200);
  });

  it("server/ISC-37: the edit form shows the handle and warns about re-signing in", async () => {
    const { app, owner } = await setup();
    await createSite(app, owner, "garden", "https://garden.example.com");
    const page = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await page.text();
    expect(html).toContain('value="garden"');
    expect(html).toContain("apps must sign in again and scripts need new tokens");
  });
});
