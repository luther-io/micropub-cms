import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

describe("server/ISC-35 & server/ISC-36: handle availability and copyable sign-in addresses", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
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
    const site = ((await createRes.json()) as { site: { id: string } }).site;
    return { app, owner, site };
  };

  const availability = async (app: ReturnType<typeof createApp>, cookie: string, query: string) => {
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites/handle-availability?${query}`, {
        headers: { Cookie: cookie, Accept: "application/json" },
      }),
      testEnv,
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { status: string }).status;
  };

  it("server/ISC-35: reports available, taken, reserved, and invalid", async () => {
    const { app, owner, site } = await setup();
    expect(await availability(app, owner.cookieHeader, "handle=brand-new")).toBe("available");
    expect(await availability(app, owner.cookieHeader, "handle=garden")).toBe("taken");
    expect(await availability(app, owner.cookieHeader, "handle=admin")).toBe("reserved");
    expect(await availability(app, owner.cookieHeader, "handle=Bad%20Handle")).toBe("invalid");
    expect(await availability(app, owner.cookieHeader, "handle=-x")).toBe("invalid");
    // A site's own handle is available to itself while editing.
    expect(await availability(app, owner.cookieHeader, `handle=garden&exclude=${site.id}`)).toBe(
      "available",
    );
  });

  it("admin-ui/ISC-5: the Sites row shows copyable connection addresses and links to the editor", async () => {
    const { app, owner, site } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    expect(html).toContain('href="/admin/sites/garden/edit/"');
    expect(html).toContain(`id="site-${site.id}-signin"`);
    expect(html).toContain(`commandfor="site-${site.id}-signin"`);
    expect(html).toContain(`${BASE}/sites/garden/`);
    expect(html).toContain(`id="site-${site.id}-base"`);
    expect(html).toContain(`commandfor="site-${site.id}-base"`);
  });

  it("server/ISC-36 and admin-ui/ISC-2: the editor shows the site's sign-in address with Copy", async () => {
    const { app, owner, site } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/edit/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    expect(html).toContain(`${BASE}/sites/garden/`);
    expect(html).toContain(`id="site-${site.id}-signin"`);
    expect(html).toContain(`commandfor="site-${site.id}-signin"`);
    expect(html).toContain(`commandfor="site-${site.id}-base"`);
    expect(html).toContain(`commandfor="site-${site.id}-site"`);
    expect(html).toContain("https://garden.example.com");
  });

  it("cms-auth/ISC-1, cms-auth/ISC-22 and admin-ui/ISC-5: copy the CMS first, then each Site and loader URL", async () => {
    const { app, owner, site } = await setup();
    const createRes = await app.fetch(
      new Request(`${BASE}/admin/sites`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "X-CSRF-Token": owner.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Plain", handle: "plain" }),
      }),
      testEnv,
    );
    expect(createRes.status).toBe(201);
    const plain = ((await createRes.json()) as { site: { id: string } }).site;
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    const copyIds = Array.from(
      html.matchAll(/command="--copy" commandfor="([^"]+)"/g),
      (m) => m[1],
    );
    expect(copyIds[0]).toBe("signin-cms");
    expect(html).toContain(`id="signin-cms" class="code-uri" translate="no">${BASE}/</code>`);
    for (const [id, handle] of [
      [site.id, "garden"],
      [plain.id, "plain"],
    ]) {
      expect(copyIds).toContain(`site-${id}-signin`);
      expect(copyIds).toContain(`site-${id}-destination`);
      expect(html).toContain(
        `id="site-${id}-destination" class="code-uri" translate="no">${BASE}/destinations/${id}</code>`,
      );
      expect(html).toContain(
        `id="site-${id}-signin" class="code-uri" translate="no">${BASE}/sites/${handle}/</code>`,
      );
    }
    expect(html).toContain(`commandfor="site-${plain.id}-site"`);
    expect(html).toContain("MPCMS_SITE for the Astro loader");
    expect(html).toContain("MPCMS_URL for the Astro loader");
  });

  it("server/ISC-36: the site form previews the address and announces availability politely", async () => {
    const { app, owner } = await setup();
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await res.text();
    expect(html).toContain("data-handle-form");
    expect(html).toContain("data-handle-input");
    expect(html).toContain("data-signin-preview");
    expect(html).toContain('<output class="field-hint" data-handle-status="" aria-live="polite">');
  });
});
