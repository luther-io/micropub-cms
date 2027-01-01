import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { D1UserRepository } from "../src/auth/user-repo";
import { sha256Base64Url } from "../src/crypto";
import type { Bindings } from "../src/env";
import { D1SiteRepository, type SiteRecord } from "../src/sites/site-repo";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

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

async function setup() {
  const { cookieHeader: cookie } = await loginViaMockGitHub(app, bindings);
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
  return { cookie, user, site };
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

async function consent(cookie: string, address: string, site: SiteRecord, hint = address) {
  const { endpoints } = await discover(address);
  const query = await authQuery(hint);
  const get = (url: string) => request(url, { headers: { Cookie: cookie } });
  const response = await get(`${endpoints.authorization_endpoint}?${query}`);
  expect(response.status).toBe(200);
  let html = await response.text();
  if (html.includes("<h1>Choose a site</h1>")) {
    expect(address).toBe(root);
    expect(hint).toBe(root);
    expect(html).not.toContain('name="csrf_token"');
    const choice = Array.from(
      html.matchAll(/href="(\/auth\?[^"]+)"/g),
      (match) => new URL(match[1]!.replaceAll("&amp;", "&"), base),
    ).find((url) => url.searchParams.get("me") === siteAddress(site));
    expect(choice).toBeDefined();
    html = await (await get(choice!.href)).text();
  }
  expect(html).toContain(`Authorizing access to <strong>${site.name}</strong> only.`);
  expect(html).toContain('action="/auth"');
  const csrf = html.match(/name="csrf_token" value="([^"]+)"/)?.[1];
  expect(Boolean(csrf)).toBe(true);
  const submit = (changes: Record<string, string> = {}, session = cookie) =>
    request(endpoints.authorization_endpoint, {
      method: "POST",
      headers: { Cookie: session },
      body: new URLSearchParams({
        ...Object.fromEntries(query),
        csrf_token: csrf!,
        decision: "approve",
        ...changes,
      }),
    });
  return { endpoints, submit };
}

async function authorize(cookie: string, address: string, site: SiteRecord, hint = address) {
  const { endpoints, submit } = await consent(cookie, address, site, hint);
  const approval = await submit();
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
  return { endpoints, exchange };
}

async function signIn(cookie: string, address: string, site: SiteRecord) {
  const { endpoints, exchange } = await authorize(cookie, address, site);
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
  expect(await config.json()).toMatchObject({ destination: [{ uid: site.siteUrl }] });
  expect((await exchange()).status).toBe(400);
  return me;
}

describe("CMS and Site IndieAuth discovery", () => {
  beforeEach(async () => resetDb(bindings.DB));

  it("uses a published URL hint to select only the matching owned Site", async () => {
    const { cookie, user, site } = await setup();
    await sites.create(user.id, { name: "Notes", slug: "notes", isDefault: true }, base);
    const me = await signIn(cookie, siteAddress(site), site);
    for (const hint of [site.siteUrl, "https://GARDEN.example.test/"]) {
      const { exchange } = await authorize(cookie, root, site, hint);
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
    expect(html).toContain("<h1>Choose a site</h1>");
    expect(html).not.toContain('name="csrf_token"');
    expect(html).not.toContain('value="approve"');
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
