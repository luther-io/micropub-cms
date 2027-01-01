import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1AuthCodeRepository } from "../src/auth/auth-code-repo";
import { D1TokenRepository } from "../src/auth/token-repo";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { D1SiteRepository } from "../src/sites/site-repo";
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

describe("server/ISC-37: Site handle changes", () => {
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

  it("cms-auth/ISC-17: a rename keeps issued tokens on the original Site and burns unused codes", async () => {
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

    await createSite(app, owner, "garden", "https://other.example.com");
    for (const token of [adminToken, appToken]) {
      const config = await app.fetch(
        new Request(`${BASE}/micropub?q=config`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        testEnv,
      );
      expect(config.status).toBe(200);
      expect(await config.json()).toMatchObject({
        destination: [{ uid: `${BASE}/destinations/${garden.id}` }],
      });
    }
    expect((await exchange(app, pendingCode, "pending-code-verifier")).status).toBe(400);
  });

  it("cms-auth/ISC-17: reusing a released handle never restores revoked credentials", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const oldToken = await mintToken(app, owner, garden.id, "Old");
    expect(await new D1TokenRepository(testEnv.DB).revokeByPlaintext(oldToken)).toBe(true);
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
    expect(await tokenWorks(app, otherToken)).toBe(401);
    expect(await tokenWorks(app, oldToken)).toBe(401);
    const fresh = await mintToken(app, owner, garden.id, "Fresh");
    expect(await tokenWorks(app, fresh)).toBe(200);
  });

  it("server/ISC-37: grant and token writes require the current Site authorization revision", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    const sites = new D1SiteRepository(testEnv.DB);
    const codes = new D1AuthCodeRepository(testEnv.DB);
    const tokens = new D1TokenRepository(testEnv.DB);
    const previous = (await sites.findById(garden.id))!;
    const verifier = "current-site-revision-verifier";

    expect((await rename(app, owner, garden.id, "orchard")).status).toBe(200);
    expect((await rename(app, owner, garden.id, "garden")).status).toBe(200);
    await expect(
      codes.createCode({
        userId: previous.userId,
        consentId: "stale-consent",
        grant: {
          mode: "selected",
          sites: [{ id: previous.id, authRevision: previous.authRevision }],
        },
        clientId: "https://outpost.example.test/",
        redirectUri: "https://outpost.example.test/callback",
        codeChallenge: await sha256Base64Url(verifier),
        codeChallengeMethod: "S256",
        me: `${BASE}/sites/garden/`,
        scope: "read",
      }),
    ).resolves.toBeNull();
    await expect(
      tokens.mintToken({
        userId: previous.userId,
        siteId: previous.id,
        siteAuthRevision: previous.authRevision,
        name: "Old grant",
        scopes: ["read"],
      }),
    ).rejects.toThrow("The Site changed");

    const freshCode = await obtainCode(app, owner, "garden", verifier);
    const fresh = await exchange(app, freshCode, verifier);
    expect(fresh.status).toBe(200);
    expect(
      await tokenWorks(app, ((await fresh.json()) as { access_token: string }).access_token),
    ).toBe(200);
  });

  it("server/ISC-37: an ordinary edit never restores a concurrently renamed handle or URL", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", `${BASE}/sites/garden`);
    const sites = new D1SiteRepository(testEnv.DB);
    const snapshot = (await sites.findById(garden.id))!;
    const find = sites.findByIdForUser.bind(sites);
    let renamed = false;
    sites.findByIdForUser = async (id, userId) => {
      const site = await find(id, userId);
      if (!renamed) {
        renamed = true;
        expect((await rename(app, owner, id, "orchard")).status).toBe(200);
      }
      return site;
    };
    const edited = await sites.update(garden.id, snapshot.userId, { name: "New title" });
    expect(edited).toMatchObject({
      name: "New title",
      slug: "orchard",
      siteUrl: `${BASE}/sites/orchard`,
    });
  });

  it("server/ISC-37: a stale rename leaves the current handle, tokens, and default untouched", async () => {
    const { app, owner } = await setup();
    const pond = await createSite(app, owner, "pond", "https://pond.example.com");
    const garden = await createSite(app, owner, "garden", `${BASE}/sites/garden`);
    const sites = new D1SiteRepository(testEnv.DB);
    const snapshot = (await sites.findById(garden.id))!;
    const find = sites.findByIdForUser.bind(sites);
    let currentToken = "";
    sites.findByIdForUser = async (id, userId) => {
      const site = await find(id, userId);
      if (!currentToken) {
        expect((await rename(app, owner, id, "orchard")).status).toBe(200);
        currentToken = await mintToken(app, owner, id, "Current revision");
      }
      return site;
    };

    await expect(
      sites.update(
        garden.id,
        snapshot.userId,
        { slug: "grove", isDefault: true },
        {
          serverBaseUrl: BASE,
          expectedAuthRevision: snapshot.authRevision,
          expectedSiteUrl: snapshot.siteUrl,
        },
      ),
    ).rejects.toThrow("This Site has changed");
    expect(await sites.findById(garden.id)).toMatchObject({ slug: "orchard", isDefault: false });
    expect((await sites.findById(pond.id))?.isDefault).toBe(true);
    expect(await tokenWorks(app, currentToken)).toBe(200);
  });

  it("server/ISC-37: a rename cannot overwrite a newer Published Site URL", async () => {
    const { app, owner } = await setup();
    const originalUrl = `${BASE}/sites/garden`;
    const customUrl = "https://publishing.example.com";
    const garden = await createSite(app, owner, "garden", originalUrl);
    const token = await mintToken(app, owner, garden.id, "Current token");
    const sites = new D1SiteRepository(testEnv.DB);
    const update = sites.update.bind(sites);
    sites.update = async (id, userId, patch, options) => {
      await update(id, userId, { siteUrl: customUrl });
      return update(id, userId, patch, options);
    };
    const renameApp = createApp({ createRepos: () => ({ sites }) });
    const submit = (target: App, siteUrl: string) =>
      target.fetch(
        new Request(`${BASE}/admin/sites/garden/`, {
          method: "POST",
          headers: jsonHeaders(owner),
          body: JSON.stringify({ handle: "orchard", site_url: siteUrl }),
        }),
        testEnv,
      );

    const stale = await submit(renameApp, `${originalUrl}/`);
    expect(stale.status).toBe(400);
    expect(await stale.json()).toMatchObject({
      error_description: "The Published Site URL has changed. Reload the page and try again.",
    });
    expect(await sites.findById(garden.id)).toMatchObject({ slug: "garden", siteUrl: customUrl });
    expect(await tokenWorks(app, token)).toBe(200);

    const replacementUrl = "https://orchard.example.com";
    expect((await submit(app, replacementUrl)).status).toBe(200);
    expect(await sites.findById(garden.id)).toMatchObject({
      slug: "orchard",
      siteUrl: replacementUrl,
    });
  });

  it("server/ISC-37: a stale edit form cannot rename a Site after its Published Site URL changes", async () => {
    const { app, owner } = await setup();
    const originalUrl = `${BASE}/sites/garden`;
    const customUrl = "https://publishing.example.com";
    const garden = await createSite(app, owner, "garden", originalUrl);
    const token = await mintToken(app, owner, garden.id, "Current token");
    const editRevision = async () => {
      const response = await app.fetch(
        new Request(`${BASE}/admin/sites/garden/edit/`, {
          headers: { Cookie: owner.cookieHeader },
        }),
        testEnv,
      );
      expect(response.status).toBe(200);
      const value = (await response.text()).match(/name="site_edit_revision" value="(\d+)"/)?.[1];
      expect(value).toBeDefined();
      return value!;
    };
    const submitForm = (revision: string, handle: string, url: string) =>
      app.fetch(
        new Request(`${BASE}/admin/sites/garden/`, {
          method: "POST",
          headers: { Cookie: owner.cookieHeader },
          body: new URLSearchParams({
            csrf_token: owner.csrfToken,
            site_id: garden.id,
            site_edit_revision: revision,
            name: "Garden",
            handle,
            site_url: url,
          }),
        }),
        testEnv,
      );

    const staleRevision = await editRevision();
    expect((await submitForm(staleRevision, "garden", customUrl)).status).toBe(303);
    const stale = await submitForm(staleRevision, "orchard", originalUrl);
    expect(stale.status).toBe(409);
    const staleHtml = await stale.text();
    expect(staleHtml).toContain("Reload site details");
    expect(staleHtml).toContain('value="orchard"');
    const sites = new D1SiteRepository(testEnv.DB);
    expect(await sites.findById(garden.id)).toMatchObject({ slug: "garden", siteUrl: customUrl });
    expect(await tokenWorks(app, token)).toBe(200);

    const replacementUrl = "https://orchard.example.com";
    expect((await submitForm(await editRevision(), "orchard", replacementUrl)).status).toBe(303);
    expect(await sites.findById(garden.id)).toMatchObject({
      slug: "orchard",
      siteUrl: replacementUrl,
    });
    expect(await tokenWorks(app, token)).toBe(200);
  });

  it("server/ISC-37: an invalid, reserved, or taken rename keeps the handle and credentials", async () => {
    const { app, owner } = await setup();
    const garden = await createSite(app, owner, "garden", "https://garden.example.com");
    await createSite(app, owner, "pond", "https://pond.example.com");
    const token = await mintToken(app, owner, garden.id, "Keep");

    for (const bad of ["admin", "Garden", "pond", "-garden", null, false, ["new-handle"]]) {
      const res = await app.fetch(
        new Request(`${BASE}/admin/sites/garden/`, {
          method: "POST",
          headers: jsonHeaders(owner),
          body: JSON.stringify({ handle: bad }),
        }),
        testEnv,
      );
      expect(res.status, String(bad)).toBe(400);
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
    expect(await tokenWorks(app, gardenToken)).toBe(200);
    expect(await tokenWorks(app, pondToken)).toBe(200);
  });

  it("server/ISC-37: the edit form explains which sign-ins a rename affects", async () => {
    const { app, owner } = await setup();
    await createSite(app, owner, "garden", "https://garden.example.com");
    const page = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/edit/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await page.text();
    expect(html).toContain('value="garden"');
    expect(html).toContain("Restart unfinished sign-ins that used the old address.");
    expect(html).toContain("Connected apps and API tokens keep working.");
  });
});
