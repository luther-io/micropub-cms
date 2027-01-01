import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1TokenRepository } from "../src/auth/token-repo";
import { D1UserRepository } from "../src/auth/user-repo";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { D1MediaRepository } from "../src/media/media-repo";
import { D1SiteRepository, type SiteRecord } from "../src/sites/site-repo";
import { createMockGitHubClient, loginViaMockGitHub, resetDb, sampleImageFile } from "./helpers";

const bindings = env as unknown as Bindings;
const base = "http://localhost:8787";
const root = `${base}/`;
const client = {
  client_id: "https://writer.example.test/",
  redirect_uri: "https://writer.example.test/callback",
};
const verifier = "synthetic-writing-app-pkce-verifier-for-tests";
const users = new D1UserRepository(bindings.DB);
const sites = new D1SiteRepository(bindings.DB);
const app = createApp({
  githubClient: createMockGitHubClient({
    "owner-code": {
      id: "1001",
      login: "owner",
      name: "Private Name",
      email: "private@example.test",
    },
    "alice-code": { id: "2002", login: "alice" },
  }),
});

const request = (url: string, init?: RequestInit) => app.fetch(new Request(url, init), bindings);
const siteAddress = (site: SiteRecord) => `${base}/sites/${site.slug}/`;
const uid = (site: SiteRecord) => `${base}/destinations/${site.id}`;
const json = (data: object) => new Blob([JSON.stringify(data)], { type: "application/json" });
const photo = (...targets: string[]) => {
  const body = new FormData();
  body.append("file", sampleImageFile("image/png", "Testing a photo.png"));
  for (const value of targets) body.append("mp-destination", value);
  return body;
};

async function setup() {
  const { cookieHeader: cookie, csrfToken } = await loginViaMockGitHub(app, bindings);
  const user = (await users.findByIdentity("github", "1001"))!;
  const site = await sites.create(
    user.id,
    {
      name: "Private Garden",
      slug: "garden",
      siteUrl: "https://garden.example.test",
    },
    base,
  );
  return { cookie, csrfToken, user, site };
}

async function discover(address: string) {
  const page = await request(address);
  expect(page.status).toBe(200);
  const html = await page.text();
  const link = page.headers.get("link")!;
  const metadataUrl = link.match(/<([^>]+)>; rel="indieauth-metadata"/)?.[1];
  expect(metadataUrl).toBe(`${base}/.well-known/oauth-authorization-server`);
  expect(link).toContain(`<${base}/micropub>; rel="micropub"`);
  expect(html).toContain(`rel="indieauth-metadata" href="${metadataUrl}"`);
  expect(html).toContain(`rel="micropub" href="${base}/micropub"`);
  const metadata = await request(metadataUrl!);
  expect(metadata.status).toBe(200);
  const endpoints = await metadata.json<{
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
  }>();
  expect(endpoints).toMatchObject({
    issuer: base,
    authorization_endpoint: `${base}/auth`,
    token_endpoint: `${base}/token`,
    code_challenge_methods_supported: ["S256"],
  });
  return { endpoints, html, page };
}

async function authQuery(me?: string) {
  const query = new URLSearchParams({
    ...client,
    response_type: "code",
    state: "fixture-state",
    scope: "read",
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
  });
  if (me) query.set("me", me);
  return query;
}

type Selection = Record<string, string | string[]>;
type ConsentOptions = { hint?: string; scope?: string; selection?: Selection };

async function consent(
  cookie: string,
  address: string,
  site: SiteRecord,
  { hint = address, scope = "read" }: ConsentOptions = {},
) {
  const { endpoints } = await discover(address);
  const query = await authQuery(hint);
  if (scope) query.set("scope", scope);
  else query.delete("scope");
  const get = (url: string) => request(url, { headers: { Cookie: cookie } });
  const response = await get(`${endpoints.authorization_endpoint}?${query}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  const html = await response.text();
  expect(html).toContain(`name="site_id" value="${site.id}"`);
  expect(html).toContain('action="/auth"');
  const defaults = new URLSearchParams();
  for (const [input, name, value] of html.matchAll(
    /<input[^>]*name="([^"]+)" value="([^"]*)"[^>]*>/g,
  )) {
    if (input.includes('type="hidden"') || input.includes("checked"))
      defaults.append(name!, value!);
  }
  expect(defaults.has("csrf_token")).toBe(true);
  const submit = (changes: Selection = {}, session = cookie) => {
    const body = new URLSearchParams(defaults);
    body.set("decision", "approve");
    for (const [key, value] of Object.entries(changes)) {
      body.delete(key);
      for (const item of [value].flat()) body.append(key, item);
    }
    return request(endpoints.authorization_endpoint, {
      method: "POST",
      headers: { Cookie: session },
      body,
    });
  };
  return { endpoints, submit, html, defaults };
}

async function authorize(
  cookie: string,
  address: string,
  site: SiteRecord,
  options: ConsentOptions = {},
) {
  const { endpoints, submit, defaults, html } = await consent(cookie, address, site, options);
  const approval = await submit(options.selection);
  expect(approval.status).toBe(302);
  const callback = new URL(approval.headers.get("location")!);
  expect(callback.origin + callback.pathname).toBe(client.redirect_uri);
  expect(callback.searchParams.get("state")).toBe("fixture-state");
  expect(callback.searchParams.getAll("iss")).toEqual([endpoints.issuer]);
  const code = callback.searchParams.get("code")!;
  expect(Boolean(code)).toBe(true);
  const exchange = (changes: Record<string, string> = {}) =>
    request(endpoints.token_endpoint, {
      method: "POST",
      body: new URLSearchParams({
        ...client,
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        ...changes,
      }),
    });
  return { endpoints, exchange, submit, defaults, html, callback };
}

async function signIn(cookie: string, address: string, site: SiteRecord) {
  const { endpoints, exchange } = await authorize(cookie, address, site, {
    selection: { all_sites: [], site_id: site.id },
  });
  const response = await exchange();
  expect(response.status).toBe(200);
  const { access_token, me } = await response.json<{ access_token: string; me: string }>();
  expect(me).toMatch(/^http:\/\/localhost:8787\/profiles\/[0-9a-f]{32}\/$/);
  const profile = await discover(me);
  expect(profile.endpoints.issuer).toBe(endpoints.issuer);
  expect(profile.endpoints.authorization_endpoint).toBe(endpoints.authorization_endpoint);
  const headers = { Authorization: `Bearer ${access_token}` };
  const lookup = await request(endpoints.token_endpoint, { headers });
  expect(await lookup.json()).toMatchObject({ me, scope: "read" });
  const config = await request(`${base}/micropub?q=config`, { headers });
  expect(await config.json()).toMatchObject({
    destination: [{ uid: uid(site), url: site.siteUrl }],
  });
  expect((await exchange()).status).toBe(400);
  return me;
}

async function connect(
  cookie: string,
  address: string,
  site: SiteRecord,
  options: ConsentOptions = {},
) {
  const { exchange, defaults, submit } = await authorize(cookie, address, site, options);
  const response = await exchange({ scope: "delete", all_sites: "1" });
  expect(response.status).toBe(200);
  const { access_token, scope, me } = await response.json<{
    access_token: string;
    scope: string;
    me: string;
  }>();
  const call = (path: string, body?: BodyInit) =>
    request(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${access_token}` },
      body,
    });
  expect(await (await call("/token")).json()).toMatchObject({
    me,
    scope,
    client_id: client.client_id,
  });
  const destinations = async () => {
    const result = await call("/micropub?q=config");
    expect(result.status).toBe(200);
    const config = await result.json<{ destination: { uid: string }[] }>();
    return config.destination.map((destination) => destination.uid).sort();
  };
  const revoke = () =>
    request(`${base}/token`, {
      method: "POST",
      body: new URLSearchParams({ action: "revoke", token: access_token }),
    });
  return { defaults, scope, me, call, destinations, submit, exchange, revoke };
}

describe("Connected Apps", () => {
  beforeEach(async () => resetDb(bindings.DB));

  const path = "/admin/connected-apps/";
  const list = (cookie: string, accept = "text/html", url = path) =>
    request(base + url, { headers: { Cookie: cookie, Accept: accept } });
  const getConnections = async (cookie: string, url = path) => {
    const response = await list(cookie, "application/json", url);
    expect(response.status).toBe(200);
    return (
      await response.json<{
        connections: { id: string; allSites: boolean; connectionName: string | null }[];
      }>()
    ).connections;
  };
  const post = (cookie: string, csrf: string, url: string, fields: Record<string, string> = {}) =>
    request(base + url, {
      method: "POST",
      headers: { Cookie: cookie },
      body: new URLSearchParams({ csrf_token: csrf, ...fields }),
    });
  async function setupConnections() {
    const owner = await setup();
    const { cookie, user, site } = owner;
    const manual = await new D1TokenRepository(bindings.DB).mintToken({
      userId: user.id,
      siteId: site.id,
      name: "Website build",
      scopes: ["read"],
    });
    const build = () =>
      request(`${base}/micropub?q=config`, {
        headers: { Authorization: `Bearer ${manual.plaintext}` },
      });
    const limited = await connect(cookie, siteAddress(site), site, { scope: "read create" });
    const all = await connect(cookie, root, site);
    return { ...owner, manual, build, limited, all };
  }

  it.each(["CMS", "Site"])(
    "cms-auth/ISC-15: names the first connection during %s approval without sharing the name with the client",
    async (start) => {
      const { cookie, site } = await setup();
      const address = start === "CMS" ? root : siteAddress(site);
      const name = "Writer on my phone";
      const { html, callback, exchange } = await authorize(cookie, address, site, {
        selection: { connection_name: `  ${name}  ` },
      });
      expect(html).toContain("Connection name (optional)");
      expect(html).toContain('name="connection_name"');
      expect(callback.searchParams.has("connection_name")).toBe(false);
      const response = await exchange({ connection_name: "Client override" });
      expect(response.status).toBe(200);
      const result = await response.json<{ access_token: string }>();
      expect(JSON.stringify(result).includes(name)).toBe(false);
      const lookup = await request(`${base}/token`, {
        headers: { Authorization: `Bearer ${result.access_token}` },
      });
      expect(lookup.status).toBe(200);
      expect((await lookup.text()).includes(name)).toBe(false);
      expect(await getConnections(cookie)).toMatchObject([
        { connectionName: name, clientId: client.client_id },
      ]);
      const page = await (await list(cookie)).text();
      expect(page).toContain(`<h2 translate="no">${name}</h2>`);
      expect(page).toContain(`Revoke “${name}”?`);
      expect(page).toContain(`Disconnect ${client.client_id}`);
      expect(page).toContain(`value="${name}"`);
    },
  );

  it("cms-auth/ISC-15: renames and clears one sign-in independently without changing access", async () => {
    const { cookie, csrfToken, limited, all, build, site } = await setupConnections();
    const original = await getConnections(cookie);
    const restricted = original.find(({ allSites }) => !allSites)!;
    const url = `${path}${restricted.id}/rename/`;
    const rename = (name: string) => post(cookie, csrfToken, url, { connection_name: name });
    const initial = await (await list(cookie)).text();
    expect(initial).toContain(`commandfor="rename-connection-${restricted.id}"`);
    expect(initial).toContain(`action="${url}"`);
    const name = 'Phone <work> & "travel"';
    const response = await rename(name);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(path);
    expect(await getConnections(cookie)).toEqual(
      original.map((entry) =>
        entry.id === restricted.id ? { ...entry, connectionName: name } : entry,
      ),
    );
    const page = await (await list(cookie)).text();
    expect(page).toContain("Phone &lt;work&gt; &amp; &quot;travel&quot;");
    expect(page).not.toContain("<work>");
    expect((await rename("   ")).status).toBe(303);
    expect(await getConnections(cookie)).toEqual(original);
    expect(await limited.destinations()).toEqual([uid(site)]);
    expect(await all.destinations()).toEqual([uid(site)]);
    expect((await build()).status).toBe(200);
  });

  it("cms-auth/ISC-15: rejects malformed names on consent and rename without changing a connection", async () => {
    const { cookie, csrfToken, site } = await setupConnections();
    const before = await getConnections(cookie);
    const url = `${path}${before[0]!.id}/rename/`;
    const { submit } = await consent(cookie, root, site);
    for (const connection_name of ["x".repeat(81), "Two\nlines"]) {
      expect((await submit({ connection_name })).status).toBe(400);
      expect((await post(cookie, csrfToken, url, { connection_name })).status).toBe(400);
    }
    expect((await post(cookie, csrfToken, url)).status).toBe(400);
    expect(await getConnections(cookie)).toEqual(before);
  });

  it("cms-auth/ISC-15: shows one row per sign-in, with the approved Sites and no manual credentials", async () => {
    const { cookie, user, site, manual } = await setupConnections();
    await sites.create(user.id, { name: "Notes" }, base);
    const page = await list(cookie);
    expect(page.headers.get("cache-control")).toBe("no-store");
    const html = await page.text();
    expect(html).toContain('href="/admin/connected-apps/" aria-current="page"');
    expect(html.match(/<h2 translate="no">https:\/\/writer.example.test\/<\/h2>/g)).toHaveLength(2);
    expect(html).toContain("All current and future Sites");
    expect(html).toContain("Private Garden (garden)");
    expect(html).toContain("create read");
    expect(html).toContain("Last used:");
    expect(html).not.toContain(manual.record.name);
    const connections = await getConnections(cookie);
    for (const output of [html, JSON.stringify(connections)]) {
      expect(/mp_[a-f0-9]{48}|token_hash|tokenHash/.test(output)).toBe(false);
      expect(output.includes(manual.record.id)).toBe(false);
    }
    expect(new Set(connections.map(({ id }) => id)).size).toBe(2);
    const restricted = connections.find(({ allSites }) => !allSites)!;
    expect(restricted).toMatchObject({
      clientId: client.client_id,
      scopes: ["create", "read"],
      lastUsedAt: expect.any(String),
      approvedAt: expect.any(String),
      sites: [{ name: site.name, handle: site.slug }],
    });
    expect(html).toContain(`action="${path}${restricted.id}/revoke/"`);
    expect(html).toContain(`commandfor="revoke-connection-${restricted.id}"`);
    for (const url of ["/admin/tokens", `/admin/sites/${site.slug}/tokens/`]) {
      const result = await (await list(cookie, "application/json", url)).json();
      expect(result).toMatchObject({ tokens: [{ id: manual.record.id }] });
    }
    const tokens = await (
      await list(cookie, "text/html", `/admin/sites/${site.slug}/tokens/`)
    ).text();
    expect(tokens).toContain(manual.record.name);
    expect(tokens).not.toContain(restricted.id);
  });

  it("cms-auth/ISC-15: records consent time before exchange and shows only surviving selected Sites", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const { exchange } = await authorize(cookie, root, site, {
      selection: { all_sites: [], site_id: [site.id, other.id] },
    });
    const approved = "2026-12-01T01:02:03.000Z";
    await bindings.DB.prepare("UPDATE auth_codes SET created_at = ?").bind(approved).run();
    expect((await exchange()).status).toBe(200);
    await sites.delete(site.id, user.id);
    await sites.create(user.id, { name: "Replacement", slug: site.slug }, base);
    const html = await (await list(cookie)).text();
    expect(html).toContain(`datetime="${approved}"`);
    expect(html).toContain("Never");
    expect(html).toContain("Notes (notes)");
    expect(html).not.toContain("Replacement");
    expect(html).not.toContain("All current and future Sites");
  });

  it("cms-auth/ISC-15: identifies older connections by exchange date when approval time is unknown", async () => {
    const { cookie, user, site } = await setup();
    const { record } = await new D1TokenRepository(bindings.DB).mintToken({
      userId: user.id,
      siteId: site.id,
      name: "IndieAuth",
      clientId: client.client_id,
      scopes: ["read"],
    });
    const html = await (await list(cookie)).text();
    expect(html).toContain(`Connected: <time datetime="${record.createdAt}"`);
    expect(html).not.toContain("Approved:");
  });

  it.each(["Admin", "app"])(
    "cms-auth/ISC-16: revoking through %s disables only that sign-in",
    async (method) => {
      const { cookie, csrfToken, limited, all, build, site } = await setupConnections();
      const connections = await getConnections(cookie);
      const id = connections.find(({ allSites }) => !allSites)!.id;
      if (method === "Admin") {
        const response = await post(cookie, csrfToken, `${path}${id}/revoke/`);
        expect(response.status).toBe(303);
        expect(response.headers.get("location")).toBe(path);
      } else {
        expect((await limited.revoke()).status).toBe(200);
      }
      expect((await limited.call("/micropub?q=config")).status).toBe(401);
      expect(
        (await post(cookie, csrfToken, `${path}${id}/rename/`, { connection_name: "Gone" })).status,
      ).toBe(404);
      expect(await all.destinations()).toEqual([uid(site)]);
      expect((await build()).status).toBe(200);
      expect(await (await list(cookie)).text()).not.toContain(id);
      expect((await all.revoke()).status).toBe(200);
      expect(await (await list(cookie)).text()).toContain("No apps connected.");
    },
  );

  it("cms-auth/ISC-16: rejects foreign, forged and wrong-kind requests without disclosing or revoking access", async () => {
    const { cookie, csrfToken, limited, all, manual, build, site } = await setupConnections();
    await users.createUserWithIdentity({
      provider: "github",
      providerUserId: "2002",
      username: "alice",
    });
    const alice = await loginViaMockGitHub(app, bindings, "alice-code");
    const id = (await getConnections(cookie))[0]!.id;
    const url = `${path}${id}/revoke/`;
    expect((await list("", "application/json")).status).toBe(401);
    expect(
      await getConnections(alice.cookieHeader, `${path}?user_id=${manual.record.userId}`),
    ).toEqual([]);
    expect(await (await list(alice.cookieHeader)).text()).not.toContain(client.client_id);
    expect((await post(alice.cookieHeader, alice.csrfToken, url)).status).toBe(404);
    expect((await post(cookie, alice.csrfToken, url)).status).toBe(403);
    expect((await post(cookie, "", url)).status).toBe(403);
    expect((await post(cookie, csrfToken, `${path}${manual.record.id}/revoke/`)).status).toBe(404);
    const rename = `${path}${id}/rename/`;
    const fields = { connection_name: "Unwanted" };
    expect((await post(alice.cookieHeader, alice.csrfToken, rename, fields)).status).toBe(404);
    expect((await post(cookie, alice.csrfToken, rename, fields)).status).toBe(403);
    expect(
      (await post(cookie, csrfToken, `${path}${manual.record.id}/rename/`, fields)).status,
    ).toBe(404);
    expect((await getConnections(cookie)).every((entry) => entry.connectionName === null)).toBe(
      true,
    );
    for (const action of ["revoke", "delete"]) {
      expect((await post(cookie, csrfToken, `/admin/tokens/${id}/${action}`)).status).toBe(404);
    }
    expect(await limited.destinations()).toEqual([uid(site)]);
    expect(await all.destinations()).toEqual([uid(site)]);
    expect((await build()).status).toBe(200);
  });
});

describe("IndieAuth Site and permission selection", () => {
  beforeEach(async () => resetDb(bindings.DB));

  it.each(["CMS", "Site"])(
    "cms-auth/ISC-4, 5, 25, 30: %s defaults depend on the explicit hint",
    async (start) => {
      const { cookie, user, site } = await setup();
      const other = await sites.create(user.id, { name: "Notes", isDefault: true }, base);
      const address = start === "CMS" ? root : siteAddress(site);
      const known = await connect(cookie, address, site, { scope: "" });
      expect(known.defaults.has("all_sites")).toBe(start === "CMS");
      expect(known.defaults.getAll("site_id")).toEqual(start === "Site" ? [site.id] : []);
      expect(known.defaults.getAll("scope")).toEqual(["read"]);
      expect(known.scope).toBe("read");
      expect(await known.destinations()).toEqual(
        start === "CMS" ? [uid(site), uid(other)].sort() : [uid(site)],
      );
      for (const hint of ["", known.me]) {
        const ambiguous = await connect(cookie, address, site, {
          hint,
          selection: { site_id: other.id },
        });
        expect(ambiguous.defaults.has("all_sites")).toBe(false);
        expect(ambiguous.defaults.has("site_id")).toBe(false);
        expect(ambiguous.me).toBe(known.me);
        expect(await ambiguous.destinations()).toEqual([uid(other)]);
      }
    },
  );

  it("cms-auth/ISC-5, 6, 27: narrows requested permissions and Sites and consumes consent and code once", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const connection = await connect(cookie, root, site, {
      scope: "create update unsupported media read",
      selection: { all_sites: [], site_id: other.id, scope: ["media", "read"] },
    });
    expect(connection.defaults.getAll("scope")).toEqual(["create", "update", "media", "read"]);
    expect(connection.scope).toBe("media read");
    expect(await connection.destinations()).toEqual([uid(other)]);
    expect(
      (
        await connection.call(
          "/micropub",
          new URLSearchParams({ h: "entry", content: "Testing a note" }),
        )
      ).status,
    ).toBe(403);
    expect((await connection.call(`/micropub?q=source&mp-destination=${uid(site)}`)).status).toBe(
      403,
    );
    expect((await connection.submit()).status).toBe(400);
    expect((await connection.exchange()).status).toBe(400);
    const expired = await authorize(cookie, root, site);
    await bindings.DB.prepare(
      "UPDATE auth_codes SET expires_at = '2000-01-01' WHERE used_at IS NULL",
    ).run();
    expect((await expired.exchange()).status).toBe(400);
    expect(await bindings.DB.prepare("SELECT count(*) FROM access_tokens").first("count(*)")).toBe(
      1,
    );
  });

  it("cms-auth/ISC-17: pending consent and codes depend on the original handle even when another Site was selected", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const address = siteAddress(site);
    const pending = await consent(cookie, address, site);
    const selection = { site_id: other.id };
    const code = await authorize(cookie, address, site, { selection });
    const active = await connect(cookie, address, site);
    await sites.update(site.id, user.id, { slug: "orchard" });
    await sites.create(user.id, { name: "Replacement", slug: site.slug }, base);
    expect((await pending.submit(selection)).status).toBe(400);
    expect((await code.exchange()).status).toBe(400);
    expect(await active.destinations()).toEqual([uid(site)]);
  });

  it("cms-auth/ISC-8, 13, 18: only all-Sites follows new owned Sites; access ends on deletion", async () => {
    const { cookie, user, site } = await setup();
    const scope = "create update delete media read draft";
    const all = await connect(cookie, root, site, { scope });
    expect(await all.destinations()).toEqual([uid(site)]);
    expect((await all.call("/micropub?q=source")).status).toBe(200);
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const fixed = await connect(cookie, siteAddress(site), site, {
      scope,
      selection: { site_id: [site.id, other.id] },
    });
    const initial = [uid(site), uid(other)].sort();
    for (const connection of [all, fixed]) {
      expect(await connection.destinations()).toEqual(initial);
      for (const path of ["/micropub?q=category", "/micropub?q=source", "/media?q=source"]) {
        expect((await connection.call(`${path}&mp-destination=${uid(other)}`)).status).toBe(200);
      }
    }
    const third = await sites.create(user.id, { name: "Photos", isDefault: true }, base);
    const alice = await users.createUserWithIdentity({
      provider: "github",
      providerUserId: "2002",
      username: "alice",
    });
    const foreign = await sites.create(alice.id, { name: "Elsewhere" }, base);
    expect(await all.destinations()).toEqual([...initial, uid(third)].sort());
    expect(await fixed.destinations()).toEqual(initial);
    for (const [connection, target] of [
      [all, foreign],
      [fixed, third],
    ] as const) {
      for (const path of ["/micropub?q=source", "/media?q=source"]) {
        expect((await connection.call(`${path}&mp-destination=${uid(target)}`)).status).toBe(403);
      }
      expect((await connection.call("/media", photo(uid(target)))).status).toBe(403);
      expect(
        (
          await connection.call(
            "/micropub",
            new URLSearchParams({ content: "Testing a note", "mp-destination": uid(target) }),
          )
        ).status,
      ).toBe(403);
    }
    await sites.delete(site.id, user.id);
    expect(await fixed.destinations()).toEqual([uid(other)]);
    expect((await fixed.call(`/micropub?q=source&mp-destination=${uid(site)}`)).status).toBe(403);
    expect((await fixed.call("/media", photo(uid(site)))).status).toBe(403);
    await sites.delete(other.id, user.id);
    expect((await fixed.call("/token")).status).toBe(401);
    expect((await fixed.call("/media", photo())).status).toBe(401);
    expect(await all.destinations()).toEqual([uid(third)]);
    await sites.delete(third.id, user.id);
    expect((await all.call("/token")).status).toBe(401);
    await sites.create(user.id, { name: "Replacement", slug: site.slug }, base);
    expect((await fixed.call("/micropub?q=config")).status).toBe(401);
    expect((await all.call("/micropub?q=config")).status).toBe(401);
  });

  it("cms-auth/ISC-18: reusing a deleted handle cannot revive grants or disturb another owner", async () => {
    const { cookie, user, site } = await setup();
    const alice = await users.createUserWithIdentity({
      provider: "github",
      providerUserId: "2002",
      username: "alice",
    });
    const foreign = await sites.create(alice.id, { name: "Elsewhere" }, base);
    const login = await loginViaMockGitHub(app, bindings, "alice-code");
    const independent = await connect(login.cookieHeader, root, foreign);
    const limited = await connect(cookie, siteAddress(site), site);
    const pending = await consent(cookie, siteAddress(site), site);
    const code = await authorize(cookie, root, site);
    await sites.delete(site.id, user.id);
    await sites.create(user.id, { name: "Replacement", slug: site.slug }, base);
    expect((await limited.call("/micropub?q=config")).status).toBe(401);
    expect((await pending.submit()).status).toBe(400);
    expect((await code.exchange()).status).toBe(400);
    expect(await independent.destinations()).toEqual([uid(foreign)]);
  });

  it("cms-auth/ISC-9: renaming keeps the UID; reusing a deleted Site's domain does not", async () => {
    const { cookie, user, site } = await setup();
    const connection = await connect(cookie, root, site, { scope: "create read" });
    await sites.create(user.id, { name: "Notes" }, base);
    const changes = { name: "Orchard", slug: "orchard", siteUrl: "https://new.example.test" };
    await sites.update(site.id, user.id, changes);
    const config = await connection.call("/micropub?q=config");
    expect((await config.json<{ destination: unknown[] }>()).destination).toContainEqual({
      uid: uid(site),
      name: changes.name,
      url: changes.siteUrl,
    });
    const post = () =>
      connection.call(
        "/micropub",
        new URLSearchParams({ "mp-destination": uid(site), content: "Testing a note" }),
      );
    expect((await post()).headers.get("location")).toContain(`${changes.siteUrl}/notes/`);
    await sites.delete(site.id, user.id);
    const replacement = await sites.create(user.id, changes, base);
    expect(uid(replacement)).not.toBe(uid(site));
    expect(await connection.destinations()).toContain(uid(replacement));
    expect((await post()).status).toBe(403);
  });

  it("cms-auth/ISC-10, 13: post reads, categories, edits and recovery stay on the chosen Site", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const { call } = await connect(cookie, root, site, { scope: "create read update delete" });
    const query = `mp-destination=${uid(other)}`;
    const created = await call(
      "/micropub",
      json({
        properties: {
          "mp-destination": [uid(other)],
          category: ["garden"],
          content: ["Testing a note"],
        },
      }),
    );
    expect(created.status).toBe(201);
    const url = created.headers.get("location")!;
    expect(url).toContain(`${other.siteUrl}/notes/`);
    const source = `/micropub?q=source&url=${encodeURIComponent(url)}`;
    const action = (name: string, target: SiteRecord) =>
      call(
        "/micropub",
        json({
          action: name,
          url,
          "mp-destination": uid(target),
          replace: { content: ["Updated note"] },
        }),
      );
    expect(await (await call(`/micropub?q=category&${query}`)).json()).toEqual({
      categories: ["garden"],
    });
    expect(await (await call("/micropub?q=category")).json()).toEqual({ categories: [] });
    expect(await (await call(`/micropub?q=source&${query}`)).json()).toMatchObject({
      paging: { total: 1 },
    });
    expect((await call(source)).status).toBe(404);
    for (const name of ["update", "delete", "undelete"]) {
      expect((await action(name, site)).status).toBe(404);
      expect((await action(name, other)).status).toBe(200);
      const result = await call(`${source}&${query}`);
      if (name === "delete") expect(result.status).toBe(404);
      else expect(await result.json()).toMatchObject({ properties: { content: ["Updated note"] } });
    }
    expect(await (await call("/micropub?q=source")).json()).toMatchObject({ items: [] });
  });

  it("cms-auth/ISC-11, 13: rejects mixed targets and foreign media before saving", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Photos" }, base);
    const { call } = await connect(cookie, root, site, { scope: "read create update media" });
    const a = uid(site),
      b = uid(other);
    const query = `mp-destination=${a}`;
    const properties = { content: ["Testing a note"] };
    for (const value of [null, "", [], [a, b], 1, site.siteUrl, `${b}/`]) {
      expect(
        (await call("/micropub", json({ properties, "mp-destination": value }))).status,
      ).toBeGreaterThanOrEqual(400);
    }
    expect(
      (
        await call(
          "/micropub",
          json({ "mp-destination": a, properties: { ...properties, "mp-destination": [b] } }),
        )
      ).status,
    ).toBe(400);
    const params = new URLSearchParams({ content: "Testing a note", "mp-destination": b });
    expect((await call(`/micropub?${query}`, params)).status).toBe(400);
    params.append("mp-destination", a);
    expect((await call("/micropub", params)).status).toBe(400);
    for (const path of ["/micropub?q=source", "/media?q=source"]) {
      expect((await call(`${path}&mp-destination=`)).status).toBe(400);
      expect((await call(`${path}&${query}&mp-destination=${b}`)).status).toBe(400);
    }
    expect((await call(`/media?${query}`, photo(b))).status).toBe(400);
    expect((await call("/media", photo(a, b))).status).toBe(400);
    expect((await call("/media", photo(""))).status).toBe(400);
    expect(await bindings.DB.prepare("SELECT count(*) AS n FROM media_assets").first("n")).toBe(0);
    const uploaded = await call("/media", photo(b));
    expect(uploaded.status).toBe(201);
    const url = uploaded.headers.get("location")!;
    expect(url).toContain(`/${other.id}/`);
    const [asset] = await new D1MediaRepository(bindings.DB).listAllBySite(other.id);
    expect(asset!.originalR2Key).toMatch(`originals/${other.id}/`);
    expect(await bindings.MEDIA_ORIGINALS.head(asset!.originalR2Key!)).not.toBeNull();
    const variants = Object.values(asset!.variants);
    expect(variants.length).toBeGreaterThan(0);
    for (const variant of variants) {
      expect(variant.r2Key.startsWith(`${other.id}/`)).toBe(true);
      expect(await bindings.MEDIA.head(variant.r2Key)).not.toBeNull();
    }
    expect(await (await call("/media?q=source")).json()).toMatchObject({ items: [] });
    expect(await (await call(`/media?q=source&mp-destination=${b}`)).json()).toMatchObject({
      items: [{ url }],
    });
    expect((await call("/micropub", json({ properties: { photo: [url] } }))).status).toBe(403);
    expect(await bindings.DB.prepare("SELECT count(*) AS n FROM posts").first("n")).toBe(0);
    const post = await call("/micropub", json({ properties }));
    expect(
      (
        await call(
          "/micropub",
          json({ action: "update", url: post.headers.get("location"), replace: { photo: [url] } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await call(`/micropub?mp-destination=${b}`, json({ properties: { photo: [url] } }))).status,
    ).toBe(201);
  });

  it("cms-auth/ISC-12: omitted targets use the sole Site or authorized default, otherwise fail", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const { call } = await connect(cookie, siteAddress(site), site, {
      scope: "create read media",
      selection: { site_id: [site.id, other.id] },
    });
    const note = () => call("/micropub", new URLSearchParams({ content: "Testing a note" }));
    const check = async (target: SiteRecord) => {
      expect((await note()).headers.get("location")).toContain(`${target.siteUrl}/notes/`);
      expect((await call("/media", photo())).headers.get("location")).toContain(`/${target.id}/`);
    };
    await check(site);
    await sites.setDefault(other.id, user.id);
    await check(other);
    await sites.create(user.id, { name: "Outside", isDefault: true }, base);
    expect((await note()).status).toBe(400);
    expect((await call("/media", photo())).status).toBe(400);
    for (const path of ["/micropub?q=source", "/micropub?q=category", "/media?q=source"]) {
      expect((await call(path)).status).toBe(400);
    }
    await sites.delete(site.id, user.id);
    await check(other);
  });

  it("discloses media metadata and rejects draft access without a post-reading scope", async () => {
    const { cookie, site } = await setup();
    for (const scope of ["read", "create"]) {
      const { html, submit } = await consent(cookie, root, site, { scope: `${scope} draft` });
      expect(html).toContain("list media with metadata (including location when available)");
      expect(html).toContain("requires read, create or update");
      const response = await submit({ scope: "draft" });
      expect(response.status).toBe(400);
      expect(response.headers.has("location")).toBe(false);
    }
    const query = await authQuery(root);
    query.set("scope", "draft");
    expect((await request(`${base}/auth?${query}`, { headers: { Cookie: cookie } })).status).toBe(
      400,
    );
    expect(await bindings.DB.prepare("SELECT 1 FROM auth_codes").first()).toBeNull();
    const grant = await connect(cookie, root, site, { scope: "read draft" });
    expect(grant.scope).toBe("read draft");
  });

  it("cms-auth/ISC-26: rejects empty, conflicting, forged and unrequested selections", async () => {
    const { cookie, user, site } = await setup();
    const alice = await users.createUserWithIdentity({
      provider: "github",
      providerUserId: "2002",
      username: "alice",
    });
    const foreign = await sites.create(alice.id, { name: "Elsewhere" }, base);
    const { submit, html } = await consent(cookie, siteAddress(site), site);
    expect(html).not.toContain(foreign.id);
    const added = await sites.create(user.id, { name: "Notes" }, base);
    const invalid: Selection[] = [
      { site_id: [] },
      { site_id: [site.id, foreign.id] },
      { site_id: added.id },
      { site_id: [site.id, site.id] },
      { all_sites: "1" },
      { all_sites: "yes", site_id: [] },
      { scope: [] },
      { scope: ["read", "delete"] },
      { scope: "invalid" },
      { state: ["fixture-state", "other"] },
      { csrf_token: "invalid" },
    ];
    for (const fields of invalid) {
      const response = await submit(fields);
      expect([400, 403]).toContain(response.status);
      expect(response.headers.has("location")).toBe(false);
    }
    const denied = await submit({ decision: "deny", site_id: [], scope: [] });
    const url = new URL(denied.headers.get("location")!);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.has("code")).toBe(false);
    const unsupported = await authQuery(root);
    unsupported.set("scope", "unknown");
    expect(
      (await request(`${base}/auth?${unsupported}`, { headers: { Cookie: cookie } })).status,
    ).toBe(400);
    expect(await bindings.DB.prepare("SELECT 1 FROM auth_codes").first()).toBeNull();
    expect(await bindings.DB.prepare("SELECT 1 FROM access_tokens").first()).toBeNull();
  });

  it("rechecks every selected Site and the sign-in handle at exchange", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes" }, base);
    const pending = await authorize(cookie, root, site, {
      selection: { all_sites: [], site_id: [site.id, other.id] },
    });
    const changed = await authorize(cookie, siteAddress(other), site, {
      selection: { site_id: site.id },
    });
    await sites.update(other.id, user.id, { slug: "journal" });
    expect((await pending.exchange()).status).toBe(400);
    expect((await changed.exchange()).status).toBe(400);
    expect(await bindings.DB.prepare("SELECT 1 FROM access_tokens").first()).toBeNull();
  });
});

describe("CMS and Site IndieAuth discovery", () => {
  beforeEach(async () => resetDb(bindings.DB));

  it("uses a published URL hint to select only the matching owned Site", async () => {
    const { cookie, user, site } = await setup();
    await sites.create(user.id, { name: "Notes", slug: "notes", isDefault: true }, base);
    const me = await signIn(cookie, siteAddress(site), site);
    for (const hint of [site.siteUrl, "https://GARDEN.example.test/"]) {
      const { exchange, defaults } = await authorize(cookie, root, site, { hint });
      expect(defaults.getAll("site_id")).toEqual([site.id]);
      const response = await exchange();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ me });
    }
    for (const hint of ["https://garden.example.test/other", "https://unknown.example.test/"]) {
      const response = await request(`${base}/auth?${await authQuery(hint)}`, {
        headers: { Cookie: cookie },
      });
      expect(response.status).toBe(404);
    }
  });

  it("keeps the legacy authorization path pinned to its owned Site", async () => {
    const { cookie, user, site } = await setup();
    const other = await sites.create(user.id, { name: "Notes", slug: "notes" }, base);
    for (const hint of [`${site.siteUrl}/`, siteAddress(other)]) {
      const response = await request(`${siteAddress(site)}auth?${await authQuery(hint)}`, {
        headers: { Cookie: cookie },
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(
        `Authorizing access to <strong>${site.name}</strong> only.`,
      );
    }
  });

  it("never treats a reserved CMS path as a published URL hint for a different Site", async () => {
    const { cookie, user, site } = await setup();
    for (const hint of [`${base}/sites/unknown`, `${base}/profiles/${"0".repeat(32)}`]) {
      await sites.update(site.id, user.id, { siteUrl: hint });
      const response = await request(`${base}/auth?${await authQuery(hint)}`, {
        headers: { Cookie: cookie },
      });
      expect(response.status).toBe(404);
    }
  });

  it("cms-auth/ISC-2, cms-auth/ISC-3, cms-auth/ISC-23: both paths and rediscovery agree through Site changes", async () => {
    const { cookie, user, site } = await setup();
    const me = await signIn(cookie, root, site);
    expect(await signIn(cookie, siteAddress(site), site)).toBe(me);
    const verify = async (current: SiteRecord) => {
      expect(await signIn(cookie, root, current)).toBe(me);
      expect(await signIn(cookie, siteAddress(current), current)).toBe(me);
    };
    const renamed = (await sites.update(site.id, user.id, { slug: "orchard" }))!;
    await verify(renamed);
    const moved = (await sites.update(site.id, user.id, { siteUrl: "https://new.example.test" }))!;
    await verify(moved);
    const other = await sites.create(user.id, { name: "Notes", slug: "notes" }, base);
    await sites.setDefault(other.id, user.id);
    await verify(moved);
    expect(await signIn(cookie, siteAddress(other), other)).toBe(me);
  });

  it("cms-auth/ISC-24: public profiles are distinct, opaque and disclose no account or Site details", async () => {
    const { cookie, user, site } = await setup();
    const alice = await users.createUserWithIdentity({
      provider: "github",
      providerUserId: "2002",
      username: "alice",
      meUrl: "https://personal.example.test/",
    });
    const other = await sites.create(alice.id, { name: "Second Blog", slug: "blog" }, base);
    const login = await loginViaMockGitHub(app, bindings, "alice-code");
    const me = await signIn(cookie, root, site);
    const second = await signIn(login.cookieHeader, root, other);
    expect(second).not.toBe(me);
    const { html, page } = await discover(me);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("set-cookie")).toBeNull();
    expect(html).toContain('name="robots" content="noindex"');
    expect(html === (await discover(second)).html).toBe(true);
    for (const value of [
      user.id,
      user.username,
      user.email!,
      user.displayName!,
      site.name,
      site.siteUrl,
      site.id,
      alice.id,
      alice.meUrl!,
      other.id,
    ]) {
      expect((html + page.headers.get("link") + me + second).includes(value)).toBe(false);
    }
    for (const id of [user.id, user.username, "0".repeat(32)]) {
      const missing = await request(`${base}/profiles/${id}/`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("link")).toBeNull();
    }
    for (const hint of [
      siteAddress(other),
      second,
      `${base}/sites/unknown/`,
      "https://wrong.example.test/sites/garden/",
    ]) {
      const res = await request(`${base}/auth?${await authQuery(hint)}`, {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("requires an explicit choice when me is missing and the owner has several Sites", async () => {
    const { cookie, user } = await setup();
    await sites.create(user.id, { name: "Notes" }, base);
    const response = await request(`${base}/auth?${await authQuery()}`, {
      headers: { Cookie: cookie },
    });
    const html = await response.text();
    expect(html).toContain('name="all_sites"');
    expect(html).not.toMatch(/name="(?:site_id|all_sites)"[^>]*checked/);
    expect(html).toContain('value="approve"');
  });

  it("offers no consent without a Site and rejects unknown legacy handles before login", async () => {
    const { cookieHeader: cookie } = await loginViaMockGitHub(app, bindings);
    const query = await authQuery(root);
    const empty = await request(`${base}/auth?${query}`, { headers: { Cookie: cookie } });
    expect(empty.status).toBe(404);
    expect(await empty.text()).not.toContain('value="approve"');
    expect((await request(`${base}/sites/unknown/auth?${query}`)).status).toBe(404);
  });

  it("a released handle cannot redirect CMS consent or a pending code to a replacement Site", async () => {
    const { cookie, user, site } = await setup();
    const { submit } = await consent(cookie, root, site);
    const { exchange } = await authorize(cookie, siteAddress(site), site);
    await sites.update(site.id, user.id, { slug: "orchard" });
    await sites.create(user.id, { name: "Replacement", slug: "garden" }, base);
    expect((await submit()).status).toBe(400);
    expect((await exchange()).status).toBe(400);
    expect(await bindings.DB.prepare("SELECT 1 FROM access_tokens").first()).toBeNull();
  });

  it.each(["CMS", "Site"])(
    "%s sign-in rejects invalid redirects, issuer, PKCE and consent substitution",
    async (start) => {
      const { cookie, site } = await setup();
      const address = start === "CMS" ? root : siteAddress(site);
      for (const [key, value] of [
        ["redirect_uri", "https://wrong.example.test/callback"],
        ["redirect_uri", `${client.redirect_uri}#fragment`],
        ["redirect_uri", `${client.redirect_uri}?iss=https://wrong.example.test`],
        ["redirect_uri", `${client.redirect_uri}?code=unexpected`],
        ["iss", "https://wrong.example.test"],
        ["code_challenge_method", "plain"],
      ] as const) {
        const query = await authQuery(address);
        query.set(key, value);
        const res = await request(`${base}/auth?${query}`, { headers: { Cookie: cookie } });
        expect(res.status).toBe(400);
        expect(res.headers.get("location")).toBeNull();
      }
      const { submit } = await consent(cookie, address, site);
      const second = await loginViaMockGitHub(app, bindings);
      expect((await submit({}, second.cookieHeader)).status).toBe(403);
      expect((await submit({ state: "different" })).status).toBe(403);
      expect((await submit({ code_challenge: await sha256Base64Url("changed") })).status).toBe(403);
      expect((await submit({ redirect_uri: `${client.redirect_uri}/other` })).status).toBe(403);
      expect((await submit({ decision: "invalid" })).status).toBe(400);
      expect(await bindings.DB.prepare("SELECT 1 FROM auth_codes").first()).toBeNull();
      for (const [key, value] of [
        ["code_verifier", "incorrect"],
        ["redirect_uri", `${client.redirect_uri}/other`],
        ["client_id", "https://other.example.test/"],
        ["iss", "https://wrong.example.test"],
      ] as const) {
        const { exchange } = await authorize(cookie, address, site);
        expect((await exchange({ [key]: value })).status).toBe(400);
      }
      expect(await bindings.DB.prepare("SELECT 1 FROM access_tokens").first()).toBeNull();
    },
  );
});
