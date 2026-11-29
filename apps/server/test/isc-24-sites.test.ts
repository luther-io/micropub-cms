import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { resolveTargetSite } from "../src/sites/resolve-site";
import { D1SiteRepository } from "../src/sites/site-repo";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

describe("ISC-24: multi-site management in /admin", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("creates, edits, and switches default sites in /admin/sites", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");

    // Create first site (auto-default)
    const createMainRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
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
      new Request(`http://localhost:8787/admin/sites/${mainJson.site.id}`, {
        method: "POST",
        headers: {
          Cookie: cookieHeader,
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
      new Request(`http://localhost:8787/admin/sites/${mainJson.site.id}/default`, {
        method: "POST",
        headers: { Cookie: cookieHeader, Accept: "application/json" },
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

  it("resolves target site by mp-destination, pinned token, and default fallback", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const s1 = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name: "One", site_url: "https://one.example.com" }),
        }),
        testEnv,
      )
    ).json()) as { site: { id: string; userId: string } };

    const s2 = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name: "Two", site_url: "https://two.example.com" }),
        }),
        testEnv,
      )
    ).json()) as { site: { id: string; userId: string } };

    const siteRepo = new D1SiteRepository(testEnv.DB);

    const byDest = await resolveTargetSite(siteRepo, {
      userId: s1.site.userId,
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
      mpDestination: "https://missing.example.com",
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.status).toBe(400);
  });

  it("deletes sites cleanly, cascades posts, revokes site-pinned tokens, and promotes a new default", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const createSite = async (name: string, siteUrl: string) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ name, site_url: siteUrl }),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { site: { id: string; siteUrl: string; isDefault: boolean } })
        .site;
    };

    const site1 = await createSite("Site One", "https://one.example.com");
    const site2 = await createSite("Site Two", "https://two.example.com");
    expect(site1.isDefault).toBe(true);

    // Verify HTML confirmation dialog markup on /admin/sites
    const sitesHtml = await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        }),
        testEnv,
      )
    ).text();
    expect(sitesHtml).toContain(
      `<button type="button" class="danger" command="show-modal" commandfor="delete-site-${site2.id}">Delete Site</button>`,
    );
    expect(sitesHtml).toContain(
      `<dialog id="delete-site-${site2.id}" aria-labelledby="delete-site-title-${site2.id}">`,
    );
    expect(sitesHtml).toContain("autofocus>Cancel</button>");
    expect(sitesHtml).toContain(`/admin/sites/${site2.id}/delete`);
    expect(sitesHtml).not.toContain('role="dialog"');
    expect(sitesHtml).not.toContain("aria-modal");

    // Mint an unpinned token and a token pinned exclusively to site2
    const unpinnedToken = (
      (await (
        await app.fetch(
          new Request("http://localhost:8787/admin/tokens", {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ name: "All Sites", scopes: "create read" }),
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
        headers: { Authorization: `Bearer ${unpinnedToken}`, "Content-Type": "application/json" },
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
      new Request(`http://localhost:8787/admin/sites/${site2.id}/delete`, {
        method: "POST",
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(delSite2Res.status).toBe(200);
    expect(await delSite2Res.json()).toEqual({ deleted: true });

    // Token pinned to site2 must be revoked (401), not escalated to all-sites
    const pinnedAfterDelete = await app.fetch(
      new Request("http://localhost:8787/micropub?q=config", {
        headers: { Authorization: `Bearer ${pinnedToken}` },
      }),
      testEnv,
    );
    expect(pinnedAfterDelete.status).toBe(401);

    // Site1 post and unpinned token continue working; site2 posts are gone
    const sourceAfterDelete = (await (
      await app.fetch(
        new Request("http://localhost:8787/micropub?q=source", {
          headers: { Authorization: `Bearer ${unpinnedToken}` },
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

    // Create site3, then delete default site1 via DELETE /admin/sites/:id -> site3 becomes default
    const site3 = await createSite("Site Three", "https://three.example.com");
    expect(site3.isDefault).toBe(false);

    const delSite1Res = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site1.id}`, {
        method: "DELETE",
        headers: { Cookie: cookieHeader },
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
        headers: { Cookie: cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(missingRes.status).toBe(404);
  });
});
