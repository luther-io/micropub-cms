import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1UserRepository } from "../src/auth/user-repo";
import type { Bindings } from "../src/env";
import { D1SiteRepository } from "../src/sites/site-repo";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";
const RELOAD = "This Site has changed. Reload and try again.";
const app = createApp({
  githubClient: createMockGitHubClient({
    "owner-code": { id: "1001", login: "owner" },
    "alice-code": { id: "1002", login: "alice" },
  }),
});
type Auth = Awaited<ReturnType<typeof loginViaMockGitHub>>;

// Read from the app, so a new Site route is covered as soon as it is registered.
const siteRoutes = app.routes.filter(
  ({ method, path }) => method !== "ALL" && path.startsWith("/admin/sites/:handle"),
);
const writes = siteRoutes.filter(({ method }) => method !== "GET");

describe("Site guard on /admin/sites/:handle/*", () => {
  let owner: Auth;
  let alice: Auth;
  let garden: { id: string };

  beforeEach(async () => {
    await resetDb(testEnv.DB);
    owner = await loginViaMockGitHub(app, testEnv, "owner-code");
    await new D1UserRepository(testEnv.DB).createUserWithIdentity({
      username: "alice",
      provider: "github",
      providerUserId: "1002",
      providerUsername: "alice",
    });
    alice = await loginViaMockGitHub(app, testEnv, "alice-code");
    const user = await new D1UserRepository(testEnv.DB).findByIdentity("github", "1001");
    garden = await new D1SiteRepository(testEnv.DB).create(
      user!.id,
      { name: "Garden", slug: "garden" },
      BASE,
    );
  });

  const send = (
    route: { method: string; path: string },
    options: { auth?: Auth; csrf?: string; form?: object; json?: object } = {},
  ) => {
    const path = route.path
      .replace(":handle", "garden")
      .replace(":type", "note")
      .replace(":slug", "hello");
    const headers = new Headers({ Accept: "application/json" });
    if (options.auth) headers.set("Cookie", options.auth.cookieHeader);
    const csrf = options.csrf ?? options.auth?.csrfToken;
    if (csrf) headers.set("X-CSRF-Token", csrf);
    if (options.json) headers.set("Content-Type", "application/json");
    return app.fetch(
      new Request(BASE + path, {
        method: route.method,
        headers,
        body: options.form
          ? new URLSearchParams({ ...options.form })
          : options.json && JSON.stringify(options.json),
      }),
      testEnv,
    );
  };
  const label = ({ method, path }: { method: string; path: string }) => `${method} ${path}`;
  const snapshot = async () =>
    (await testEnv.DB.prepare("SELECT * FROM sites ORDER BY id").all()).results;

  it("finds the Site routes", () => {
    expect(writes.map(label)).toContain("DELETE /admin/sites/:handle/");
    expect(writes.length).toBeGreaterThanOrEqual(10);
  });

  it("hides every Site route from signed-out visitors and other Users", async () => {
    const before = await snapshot();
    for (const route of siteRoutes) {
      const body = route.method === "GET" ? {} : { form: { site_id: garden.id } };
      expect((await send(route, body)).status, label(route)).toBe(401);
      const other = await send(route, { auth: alice, ...body });
      expect(other.status, label(route)).toBe(404);
      expect(await other.json(), label(route)).toEqual({ error: "not_found" });
    }
    expect(await snapshot()).toEqual(before);
  });

  it("rejects writes with a bad CSRF token, a wrong Site ID or a form without one", async () => {
    const before = await snapshot();
    for (const route of writes) {
      const badCsrf = await send(route, { auth: owner, csrf: "bad", form: { site_id: garden.id } });
      expect(badCsrf.status, label(route)).toBe(403);
      for (const body of [
        { form: { site_id: "other" } },
        { form: { name: "No ID" } },
        { json: { site_id: "other" } },
        { json: { siteId: "other" } },
      ]) {
        const res = await send(route, { auth: owner, ...body });
        expect(res.status, label(route)).toBe(409);
        expect(await res.json(), label(route)).toEqual({
          error: "conflict",
          error_description: RELOAD,
        });
      }
    }
    expect(await snapshot()).toEqual(before);
  });

  it("lets JSON and body-less writes omit the Site ID", async () => {
    // Deletes go last so every other route still finds the Site.
    const isDelete = (route: (typeof writes)[number]) =>
      label(route).toLowerCase().includes("delete");
    for (const route of writes.filter((r) => !isDelete(r))) {
      const res = await send(route, { auth: owner, json: {} });
      expect(res.status, label(route)).toBeLessThan(500);
      expect(await res.text(), label(route)).not.toContain(RELOAD);
    }
    const noBody = await send({ method: "DELETE", path: "/admin/sites/:handle/" }, { auth: owner });
    expect(noBody.status).toBe(200);
    expect(await snapshot()).toEqual([]);
  });

  it("explains a stale browser form on an error page", async () => {
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/delete/`, {
        method: "POST",
        headers: { Cookie: owner.cookieHeader },
        body: new URLSearchParams({ csrf_token: owner.csrfToken, site_id: "other" }),
      }),
      testEnv,
    );
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(RELOAD);
  });
});
