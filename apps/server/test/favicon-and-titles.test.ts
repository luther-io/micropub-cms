import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { AccessTokenRecord } from "../src/auth/token-repo";
import type { Bindings } from "../src/env";
import type { PostRecord } from "../src/posts/types";
import type { SiteRecord } from "../src/sites/site-repo";
import {
  renderAdminPostDetailPage,
  renderAdminTokensPage,
  renderIndieAuthConsentPage,
  renderMintedTokenPage,
} from "../src/ui";
import { createMockGitHubClient } from "./helpers";

const testEnv = env as unknown as Bindings;
const now = "2026-12-08T00:00:00.000Z";

const site: SiteRecord = {
  authRevision: 0,
  editRevision: 0,
  locationLookup: false,
  id: "site-1",
  userId: "user-1",
  slug: "notes",
  name: "Notes",
  siteUrl: "https://notes.example.com",
  mediaBaseUrl: null,
  deployWebhookUrl: null,
  isDefault: true,
  createdAt: now,
  updatedAt: now,
};

function titleOf(html: string): string | undefined {
  return /<title>([^<]*)<\/title>/.exec(html)?.[1];
}

describe("favicon and page titles", () => {
  it("serves the brand mark as an SVG favicon and links it from every page", async () => {
    const app = createApp({ githubClient: createMockGitHubClient({}) });

    for (const path of ["/favicon.svg", "/favicon.ico"]) {
      const res = await app.fetch(new Request(`http://localhost:8787${path}`), testEnv);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
      expect(await res.text()).toMatch(/^<svg [^>]*viewBox="0 0 32 32"/);
    }

    for (const path of ["/", "/login"]) {
      const html = await (
        await app.fetch(new Request(`http://localhost:8787${path}`), testEnv)
      ).text();
      expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml"/>');
    }
  });

  it("names the post's site, the minted token, and the requesting app in titles", () => {
    const post = {
      id: "post-1",
      siteId: site.id,
      type: "note",
      slug: "hello",
      canonicalUrl: "https://notes.example.com/notes/hello/",
      status: "published",
      title: "Hello world",
      summary: null,
      content: "Hello world",
      contentFormat: "text",
      photos: [],
      bookmarkOf: null,
      inReplyTo: null,
      tags: [],
      publishedAt: now,
      updatedAt: now,
    } as unknown as PostRecord;
    expect(titleOf(renderAdminPostDetailPage({ site, post, csrfToken: "x" }))).toBe(
      "Hello world — Notes — Micropub CMS",
    );

    const record: AccessTokenRecord = {
      id: "tok-1",
      userId: "user-1",
      siteId: "site-1",
      name: "OutPost on Mac",
      scopes: ["create"],
      clientId: null,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
    };
    expect(
      titleOf(
        renderMintedTokenPage({
          plaintext: "secret",
          record,
          siteLabel: "Notes",
          backHref: "/admin/sites/site-1/tokens",
          serverBaseUrl: "http://localhost:8787",
          siteUrl: "https://notes.example.com",
          csrfToken: "x",
        }),
      ),
    ).toBe("Access token created: OutPost on Mac — Micropub CMS");

    expect(
      titleOf(
        renderAdminTokensPage({
          site,
          tokens: [record],
          csrfToken: "x",
          serverBaseUrl: "http://localhost:8787",
        }),
      ),
    ).toBe("Access tokens — Notes — Micropub CMS");

    expect(
      titleOf(
        renderIndieAuthConsentPage({
          username: "owner",
          clientId: "https://outpost.example.app/",
          redirectUri: "https://outpost.example.app/callback",
          state: "s",
          codeChallenge: "c",
          codeChallengeMethod: "S256",
          site,
          formAction: "/sites/notes/auth",
          consentCsrfToken: "x",
        }),
      ),
    ).toBe("Authorize outpost.example.app — Micropub CMS");
  });
});
