import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { D1ReservedHandleRepository } from "../src/sites/reserved-handle-repo";
import {
  savedNotice,
  formatCookieHeader,
  parseCookieJar,
  createMockGitHubClient,
  loginViaMockGitHub,
  resetDb,
} from "./helpers";

const testEnv = env as unknown as Bindings;
const BASE = "http://localhost:8787";

type App = ReturnType<typeof createApp>;
type Auth = { cookieHeader: string; csrfToken: string };

describe("server/ISC-44 & server/ISC-45: reserved handles managed in Settings", () => {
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

  const postForm = (app: App, owner: Auth, path: string, fields: Record<string, string>) =>
    app.fetch(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ csrf_token: owner.csrfToken, ...fields }).toString(),
      }),
      testEnv,
    );

  const createSite = (app: App, owner: Auth, handle: string) =>
    app.fetch(
      new Request(`${BASE}/admin/sites`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "X-CSRF-Token": owner.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: handle, handle, site_url: `https://${handle}.example.com` }),
      }),
      testEnv,
    );

  const availability = async (app: App, owner: Auth, handle: string) => {
    const res = await app.fetch(
      new Request(`${BASE}/admin/sites/handle-availability?handle=${handle}`, {
        headers: { Cookie: owner.cookieHeader, Accept: "application/json" },
      }),
      testEnv,
    );
    return ((await res.json()) as { status: string }).status;
  };

  const revisionOf = async (handle: string) => {
    const reservations = await new D1ReservedHandleRepository(testEnv.DB).list();
    return reservations.find((reservation) => reservation.handle === handle)!.revision;
  };

  it("server/ISC-44 and admin-ui/ISC-11: reserved handles are listed with focused dialogs and block new sites", async () => {
    const { app, owner } = await setup();
    const settings = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    const html = await settings.text();
    for (const handle of [
      "admin",
      "api",
      "auth",
      "health",
      "login",
      "media",
      "media-files",
      "micropub",
      "openapi",
      "token",
      "www",
    ]) {
      expect(html).toContain(`<code translate="no">${handle}</code>`);
    }
    for (const id of ["reserve-handle", "rename-handle-admin", "remove-handle-admin"]) {
      expect(html).toContain(`command="show-modal" commandfor="${id}"`);
      expect(html).toContain(`<dialog id="${id}"`);
    }
    const blocked = await createSite(app, owner, "admin");
    expect(blocked.status).toBe(400);
    expect(((await blocked.json()) as { error_description: string }).error_description).toContain(
      "reserved",
    );
  });

  it("server/ISC-44: add, rename, and remove reserved handles take effect immediately", async () => {
    const { app, owner } = await setup();

    expect(await availability(app, owner, "blog")).toBe("available");
    await postForm(app, owner, "/admin/settings/reserved-handles/", { handle: "blog" });
    expect(await availability(app, owner, "blog")).toBe("reserved");
    expect((await createSite(app, owner, "blog")).status).toBe(400);

    await postForm(app, owner, "/admin/settings/reserved-handles/rename/", {
      from: "blog",
      to: "weblog",
      revision: await revisionOf("blog"),
    });
    expect(await availability(app, owner, "blog")).toBe("available");
    expect(await availability(app, owner, "weblog")).toBe("reserved");

    const duplicate = await postForm(app, owner, "/admin/settings/reserved-handles/rename/", {
      from: "weblog",
      to: "admin",
      revision: await revisionOf("weblog"),
    });
    expect(duplicate.status).toBe(303);
    expect(savedNotice(duplicate).get("notice")).toBe("reserved_handle_conflict");
    expect(await availability(app, owner, "weblog")).toBe("reserved");

    await postForm(app, owner, "/admin/settings/reserved-handles/delete/", {
      handle: "weblog",
      revision: await revisionOf("weblog"),
    });
    expect(await availability(app, owner, "weblog")).toBe("available");
    expect((await createSite(app, owner, "weblog")).status).toBe(201);
  });

  it("server/ISC-44: forms for a removed reservation cannot edit its replacement", async () => {
    const { app, owner } = await setup();
    const path = "/admin/settings/reserved-handles/";
    await postForm(app, owner, path, { handle: "blog" });
    const revision = await revisionOf("blog");
    const settings = await app.fetch(
      new Request(`${BASE}/admin/settings/`, { headers: { Cookie: owner.cookieHeader } }),
      testEnv,
    );
    expect(await settings.text()).toContain(`name="revision" value="${revision}"`);

    await postForm(app, owner, `${path}delete/`, { handle: "blog", revision });
    await postForm(app, owner, path, { handle: "blog" });
    expect(await revisionOf("blog")).not.toBe(revision);
    const rename = await postForm(app, owner, `${path}rename/`, {
      from: "blog",
      to: "weblog",
      revision,
    });
    const remove = await postForm(app, owner, `${path}delete/`, { handle: "blog", revision });
    expect(savedNotice(rename).get("notice")).toBe("reserved_handle_conflict");
    expect(savedNotice(remove).get("notice")).toBe("reserved_handle_conflict");
    expect(await availability(app, owner, "blog")).toBe("reserved");
    expect(await availability(app, owner, "weblog")).toBe("available");
  });

  it("server/ISC-44: an invalid reserved handle is rejected", async () => {
    const { app, owner } = await setup();
    const res = await postForm(app, owner, "/admin/settings/reserved-handles/", {
      handle: "Bad Handle",
    });
    expect(res.status).toBe(303);
    expect(savedNotice(res).get("notice")).toBe("reserved_handle_invalid");
    expect(await availability(app, owner, "blog")).toBe("available");
  });

  it("server/ISC-45: reserving an occupied handle names the site and leaves it working", async () => {
    const { app, owner } = await setup();
    expect((await createSite(app, owner, "garden")).status).toBe(201);

    const reserve = await postForm(app, owner, "/admin/settings/reserved-handles/", {
      handle: "garden",
    });
    expect(reserve.status).toBe(303);
    const location = reserve.headers.get("location")!;
    expect(location).toBe("/admin/settings/");
    expect(savedNotice(reserve).toString()).toBe("reserved=garden&notice=reserved_handle_added");

    const settings = await app.fetch(
      new Request(`${BASE}${location}`, {
        headers: {
          Cookie: `${owner.cookieHeader}; ${formatCookieHeader(parseCookieJar(reserve))}`,
        },
      }),
      testEnv,
    );
    expect(await settings.text()).toContain("The site garden already uses this handle");

    // The existing site keeps its sign-in address, admin pages, and ordinary edits.
    expect((await app.fetch(new Request(`${BASE}/sites/garden/`), testEnv)).status).toBe(200);
    expect(
      (
        await app.fetch(
          new Request(`${BASE}/admin/sites/garden/posts/`, {
            headers: { Cookie: owner.cookieHeader },
          }),
          testEnv,
        )
      ).status,
    ).toBe(200);
    const edit = await app.fetch(
      new Request(`${BASE}/admin/sites/garden/`, {
        method: "POST",
        headers: {
          Cookie: owner.cookieHeader,
          "X-CSRF-Token": owner.csrfToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ name: "Garden Renamed" }),
      }),
      testEnv,
    );
    expect(edit.status).toBe(200);
  });
});
