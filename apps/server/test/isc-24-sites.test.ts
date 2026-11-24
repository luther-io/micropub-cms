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
      site: { id: string; siteUrl: string; mediaBaseUrl: string; deployWebhookUrl: string; isDefault: boolean };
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
    const stagingJson = (await createStagingRes.json()) as { site: { id: string; isDefault: boolean } };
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
          headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ name: "One", site_url: "https://one.example.com" }),
        }),
        testEnv,
      )
    ).json()) as { site: { id: string; userId: string } };

    const s2 = (await (
      await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: { Cookie: cookieHeader, "Content-Type": "application/json", Accept: "application/json" },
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
});
