import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { resolveTargetSite } from "../src/sites/resolve-site";
import { D1SiteRepository } from "../src/sites/site-repo";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("server/ISC-24: multi-site management in /admin", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("creates, edits, and switches default sites in /admin/sites", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    // Missing or invalid CSRF token returns 403 on state-changing site routes
    const missingCsrfRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Blocked", site_url: "https://blocked.example.com" }),
      }),
      testEnv,
    );
    expect(missingCsrfRes.status).toBe(403);

    // Create first site (auto-default)
    const createMainRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Main Blog",
          site_url: "https://blog.example.com/",
          media_base_url: "https://media.example.com/",
          deploy_webhook_url: "https://hooks.example.com/deploy-main",
        }),
      }),
      testEnv,
    );
    expect(createMainRes.status).toBe(201);
    const mainJson = (await createMainRes.json()) as {
      site: {
        id: string;
        slug: string;
        siteUrl: string;
        mediaBaseUrl: string;
        deployWebhookUrl: string;
        isDefault: boolean;
      };
    };
    expect(mainJson.site.siteUrl).toBe("https://blog.example.com");
    expect(mainJson.site.mediaBaseUrl).toBe("https://media.example.com");
    expect(mainJson.site.deployWebhookUrl).toBe("https://hooks.example.com/deploy-main");
    expect(mainJson.site.isDefault).toBe(true);

    // Create second site as default
    const createStagingRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Staging",
          site_url: "https://staging.example.com",
          is_default: true,
        }),
      }),
      testEnv,
    );
    expect(createStagingRes.status).toBe(201);
    const stagingJson = (await createStagingRes.json()) as {
      site: { id: string; isDefault: boolean };
    };
    expect(stagingJson.site.isDefault).toBe(true);

    // Update Main Blog fields and flip default back
    const updateRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${mainJson.site.slug}/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: "Primary Blog",
          deploy_webhook_url: "",
        }),
      }),
      testEnv,
    );
    expect(updateRes.status).toBe(200);
    const updatedJson = (await updateRes.json()) as {
      site: { name: string; deployWebhookUrl: string | null };
    };
    expect(updatedJson.site.name).toBe("Primary Blog");
    expect(updatedJson.site.deployWebhookUrl).toBeNull();

    const defaultRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${mainJson.site.slug}/default/`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(defaultRes.status).toBe(200);

    const listRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    const listJson = (await listRes.json()) as { sites: Array<{ id: string; isDefault: boolean }> };
    const defaultCount = listJson.sites.filter((s) => s.isDefault).length;
    expect(defaultCount).toBe(1);
    expect(listJson.sites.find((s) => s.id === mainJson.site.id)?.isDefault).toBe(true);
  });

  it("resolves target site by mp-destination and pinned token", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const s1 = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name: "One", site_url: "https://one.example.com" }),
        }),
        testEnv,
      )
    ).json()) as { site: { id: string; slug: string; userId: string } };

    const s2 = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name: "Two", site_url: "https://two.example.com" }),
        }),
        testEnv,
      )
    ).json()) as { site: { id: string; slug: string; userId: string } };

    const siteRepo = new D1SiteRepository(testEnv.DB);

    const byDest = await resolveTargetSite(siteRepo, {
      userId: s1.site.userId,
      tokenSiteId: s2.site.id,
      mpDestination: "https://two.example.com/",
    });
    expect(byDest.ok && byDest.site.id).toBe(s2.site.id);

    const byPinned = await resolveTargetSite(siteRepo, {
      userId: s1.site.userId,
      tokenSiteId: s2.site.id,
    });
    expect(byPinned.ok && byPinned.site.id).toBe(s2.site.id);

    const mismatch = await resolveTargetSite(siteRepo, {
      userId: s1.site.userId,
      tokenSiteId: s1.site.id,
      mpDestination: "https://two.example.com",
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.status).toBe(403);

    const unknown = await resolveTargetSite(siteRepo, {
      userId: s1.site.userId,
      tokenSiteId: s1.site.id,
      mpDestination: "https://missing.example.com",
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.status).toBe(400);
  });

  it("admin-ui/ISC-3: confirms deletion in the editor and removes the Site and its content", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const createSite = async (name: string, siteUrl: string) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name, site_url: siteUrl }),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return (
        (await res.json()) as {
          site: { id: string; slug: string; siteUrl: string; isDefault: boolean };
        }
      ).site;
    };

    const site1 = await createSite("Site One", "https://one.example.com");
    const site2 = await createSite("Site Two", "https://two.example.com");
    expect(site1.isDefault).toBe(true);

    const sitesHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(sitesHtml).not.toContain("Delete site");
    const editHtml = await (
      await app.fetch(
        new Request(`http://localhost:8787/admin/sites/${site2.slug}/edit/`, {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(editHtml).toContain(`command="show-modal" commandfor="delete-site-${site2.id}"`);
    expect(editHtml).toContain(
      `<dialog id="delete-site-${site2.id}" aria-labelledby="delete-site-${site2.id}-title">`,
    );
    expect(editHtml).toMatch(/autofocus(?:="")?>Cancel<\/button>/);
    expect(editHtml).toContain(`/admin/sites/${site2.slug}/delete/`);
    expect(editHtml).toContain("Delete Site Two?");
    expect(editHtml).toContain("its posts, and its access tokens");
    expect(editHtml).not.toContain('role="dialog"');
    expect(editHtml).not.toContain("aria-modal");

    // Mint a token pinned to site1 and a token pinned exclusively to site2
    const site1Token = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": csrfToken,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              name: "Site One",
              scopes: "create read",
              site_id: site1.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    const pinnedToken = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "X-CSRF-Token": csrfToken,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              name: "Pinned Site Two",
              scopes: "create read",
              site_id: site2.id,
            }),
          }),
          testEnv,
        )
      ).json()) as { token: string }
    ).token;

    // Create a post on site1 and a post on site2
    const p1Res = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${site1Token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ type: ["h-entry"], properties: { content: ["Post on site 1"] } }),
      }),
      testEnv,
    );
    expect(p1Res.status).toBe(201);

    const p2Res = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${pinnedToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ type: ["h-entry"], properties: { content: ["Post on site 2"] } }),
      }),
      testEnv,
    );
    expect(p2Res.status).toBe(201);

    // Delete site2 via POST /admin/sites/:id/delete
    const delSite2Res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site2.slug}/delete/`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(delSite2Res.status).toBe(200);
    expect(await delSite2Res.json()).toEqual({ deleted: true });

    // Site1 post and site1 token continue working; site2 posts are gone
    const pinnedAfterDelete = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${pinnedToken}` },
      }),
      testEnv,
    );
    expect(pinnedAfterDelete.status).toBe(401);

    const pinnedTokenRow = await testEnv.DB.prepare(
      "SELECT id FROM access_tokens WHERE name = 'Pinned Site Two'",
    ).first();
    expect(pinnedTokenRow).toBeNull();

    const sourceAfterDelete = (await (
      await app.fetch(
        new Request("http://localhost:8787/micropub?q=source", {
          headers: { Authorization: `Bearer ${site1Token}` },
        }),
        testEnv,
      )
    ).json()) as { items: Array<unknown> };
    expect(sourceAfterDelete.items).toHaveLength(1);

    const site2PostCount = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM posts WHERE site_id = ?",
    )
      .bind(site2.id)
      .first<{ count: number }>();
    expect(Number(site2PostCount?.count)).toBe(0);

    // Create site3, then verify DELETE without CSRF returns 403 and with CSRF succeeds
    const site3 = await createSite("Site Three", "https://three.example.com");
    expect(site3.isDefault).toBe(false);

    const badDelSite1Res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site1.slug}/`, {
        method: "DELETE",
        headers: { Cookie: cookieHeader },
      }),
      testEnv,
    );
    expect(badDelSite1Res.status).toBe(403);

    const delSite1Res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site1.slug}/`, {
        method: "DELETE",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken },
      }),
      testEnv,
    );
    expect(delSite1Res.status).toBe(200);

    const listAfterRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    const listAfterJson = (await listAfterRes.json()) as {
      sites: Array<{ id: string; isDefault: boolean }>;
    };
    expect(listAfterJson.sites).toHaveLength(1);
    expect(listAfterJson.sites[0]).toMatchObject({ id: site3.id, isDefault: true });

    // Non-existent site ID returns 404
    const missingRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites/nonexistent/delete", {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(missingRes.status).toBe(404);
  });

  it("invalidates pending site-pinned auth codes when that site is deleted", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const createSite = async (name: string, siteUrl: string) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name, site_url: siteUrl }),
        }),
        testEnv,
      );
      return ((await res.json()) as { site: { id: string; slug: string } }).site;
    };

    await createSite("Site One", "https://one.example.com");
    const site2 = await createSite("Site Two", "https://two.example.com");

    const verifier = "pkce-verifier-for-site-deletion-test";
    const challenge = await sha256Base64Url(verifier);
    const consentRes = await app.fetch(
      new Request(
        `http://localhost:8787/sites/${site2.slug}/auth?${new URLSearchParams({
          response_type: "code",
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "site-del",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }).toString()}`,
        { headers: { Cookie: cookieHeader } },
      ),
      testEnv,
    );
    const consentCsrf = (await consentRes.text()).match(/name="csrf_token"\s+value="([^"]+)"/)![1]!;

    const approveRes = await app.fetch(
      new Request(`http://localhost:8787/sites/${site2.slug}/auth`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrf_token: consentCsrf,
          client_id: "https://outpost.example.test/",
          redirect_uri: "https://outpost.example.test/callback",
          state: "site-del",
          code_challenge: challenge,
          code_challenge_method: "S256",
          scope: "create read",
          site_id: site2.id,
          decision: "approve",
        }).toString(),
      }),
      testEnv,
    );
    const code = new URL(approveRes.headers.get("location")!).searchParams.get("code")!;

    // Delete site2 before the code is exchanged
    const delRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site2.slug}/delete/`, {
        method: "POST",
        headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(delRes.status).toBe(200);

    // Exchanging the pending code must fail instead of issuing an unpinned token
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
    expect(tokenRes.status).toBe(400);
  });

  it("clears optional site URLs with null and preserves concurrent default-site changes during edits", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const createSite = async (payload: Record<string, unknown>) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(payload),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return (
        (await res.json()) as {
          site: {
            id: string;
            slug: string;
            userId: string;
            isDefault: boolean;
            mediaBaseUrl: string | null;
            deployWebhookUrl: string | null;
          };
        }
      ).site;
    };

    const siteA = await createSite({
      name: "Site A",
      site_url: "https://a.example.com",
      media_base_url: "https://cdn-a.example.com",
      deploy_webhook_url: "https://hooks.example.com/a",
      is_default: true,
    });
    const siteB = await createSite({
      name: "Site B",
      site_url: "https://b.example.com",
    });

    // Clearing optional URLs via snake_case null succeeds (#32)
    const clearRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${siteA.slug}/`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          media_base_url: null,
          deploy_webhook_url: null,
        }),
      }),
      testEnv,
    );
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as {
      site: { mediaBaseUrl: string | null; deployWebhookUrl: string | null };
    };
    expect(cleared.site.mediaBaseUrl).toBeNull();
    expect(cleared.site.deployWebhookUrl).toBeNull();

    // Concurrent setDefault(siteB) between reading and writing siteA must not leave two defaults (#28)
    const siteRepo = new D1SiteRepository(testEnv.DB);
    const origFind = siteRepo.findByIdForUser.bind(siteRepo);
    let injectedSwitch = false;
    siteRepo.findByIdForUser = async (id: string, userId: string) => {
      const record = await origFind(id, userId);
      if (!injectedSwitch && id === siteA.id) {
        injectedSwitch = true;
        await siteRepo.setDefault(siteB.id, userId);
      }
      return record;
    };

    const editedA = await siteRepo.update(siteA.id, siteA.userId, { name: "Site A Renamed" });
    expect(editedA?.name).toBe("Site A Renamed");
    expect(editedA?.isDefault).toBe(false);

    const allSites = await siteRepo.listByUser(siteA.userId);
    const defaults = allSites.filter((s) => s.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0]!.id).toBe(siteB.id);
  });

  it("server/ISC-24: the published URL is optional and defaults to the sign-in address", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");
    const jsonHeaders = {
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    // No site_url: it defaults to the Site's CMS sign-in address base.
    const noUrl = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ name: "No URL", handle: "no-url" }),
      }),
      testEnv,
    );
    expect(noUrl.status).toBe(201);
    expect(((await noUrl.json()) as { site: { siteUrl: string } }).site.siteUrl).toBe(
      "http://localhost:8787/sites/no-url",
    );
    const signIn = await app.fetch(new Request("http://localhost:8787/sites/no-url/"), testEnv);
    expect(signIn.status).toBe(200);
    const signInHtml = await signIn.text();
    expect(signInHtml).toContain("Micropub CMS does not display Posts here.");
    expect(signInHtml).not.toContain('href="http://localhost:8787/sites/no-url"');

    const renamed = await app.fetch(
      new Request("http://localhost:8787/admin/sites/no-url/", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          handle: "new-handle",
          site_url: "http://localhost:8787/sites/no-url/",
        }),
      }),
      testEnv,
    );
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { site: { siteUrl: string } }).site.siteUrl).toBe(
      "http://localhost:8787/sites/new-handle",
    );
    const profile = await app.fetch(new Request("http://localhost:8787/sites/new-handle"), testEnv);
    expect(profile.status).toBe(301);
    expect(profile.headers.get("location")).toBe("/sites/new-handle/");
    const reused = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ name: "Reused", handle: "no-url", site_url: "" }),
      }),
      testEnv,
    );
    expect(reused.status).toBe(201);

    // An explicit CMS URL is accepted now.
    const cmsUrl = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          name: "CMS",
          handle: "cms-site",
          site_url: "http://localhost:8787/",
        }),
      }),
      testEnv,
    );
    expect(cmsUrl.status).toBe(201);

    // Updating to a CMS URL is accepted too.
    const jsonUpdate = await app.fetch(
      new Request("http://localhost:8787/admin/sites/cms-site/", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ site_url: "http://localhost:8787" }),
      }),
      testEnv,
    );
    expect(jsonUpdate.status).toBe(200);

    const resetUrl = await app.fetch(
      new Request("http://localhost:8787/admin/sites/cms-site/", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ site_url: "  " }),
      }),
      testEnv,
    );
    expect(resetUrl.status).toBe(200);
    expect(((await resetUrl.json()) as { site: { siteUrl: string } }).site.siteUrl).toBe(
      "http://localhost:8787/sites/cms-site",
    );

    const page = await app.fetch(
      new Request("http://localhost:8787/admin/sites", { headers: { Cookie: cookieHeader } }),
      testEnv,
    );
    const pageHtml = await page.text();
    expect(pageHtml).toContain("Published site URL (optional)");
    expect(pageHtml).toContain("Leave blank to use this site");
  });

  it("server/ISC-24: Published Site URL writes reject embedded credentials", async () => {
    const app = createApp({
      githubClient: createMockGitHubClient({ "owner-code": { id: "1001", login: "owner" } }),
    });
    const owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    const post = (path: string, body: Record<string, string>) =>
      app.fetch(
        new Request(`http://localhost:8787${path}`, {
          method: "POST",
          headers: {
            Cookie: owner.cookieHeader,
            "X-CSRF-Token": owner.csrfToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        }),
        testEnv,
      );
    const credentialUrl = "https://fixture-user:fixture-password@garden.example.com";
    const invalidCreate = await post("/admin/sites", { name: "Garden", site_url: credentialUrl });
    expect(invalidCreate.status).toBe(400);
    expect(await invalidCreate.text()).not.toContain("fixture-password");

    const created = await post("/admin/sites", {
      name: "Garden",
      site_url: "https://garden.example.com",
    });
    expect(created.status).toBe(201);
    const invalidUpdate = await post("/admin/sites/garden/", { site_url: credentialUrl });
    expect(invalidUpdate.status).toBe(400);
    expect(await invalidUpdate.text()).not.toContain("fixture-password");
    const garden = await new D1SiteRepository(testEnv.DB).findByHandle("garden");
    expect(garden?.siteUrl).toBe("https://garden.example.com");
  });
});
