import { Hono } from "hono";
import { randomHex, timingSafeEqual } from "../crypto";
import type { Bindings } from "../env";
import { parseConfig } from "../env";
import type { GitHubOAuthClient } from "../auth/github";
import {
  clearSessionCookie,
  getSessionUser,
  prefersJson,
  readAndClearOAuthStateCookie,
  requireAdminSession,
  sanitizeReturnTo,
  setOAuthStateCookie,
  setSessionCookie,
  type SessionVariables,
} from "../auth/session";
import { D1TokenRepository, normalizeScopes } from "../auth/token-repo";
import { D1UserRepository } from "../auth/user-repo";
import { D1SiteRepository } from "../sites/site-repo";
import { escapeHtml, renderHtmlPage } from "../ui/html";

export interface AdminRouteDeps {
  githubClient: GitHubOAuthClient;
}

export function createAdminRoutes(deps: AdminRouteDeps): Hono<{
  Bindings: Bindings;
  Variables: SessionVariables;
}> {
  const app = new Hono<{ Bindings: Bindings; Variables: SessionVariables }>();

  app.get("/login", async (c) => {
    const config = parseConfig(c.env);
    const returnTo = sanitizeReturnTo(c.req.query("return_to"));
    const existingUser = await getSessionUser(c, config);
    if (existingUser) {
      return c.redirect(returnTo, 302);
    }

    const authorizeHref = `/auth/github?return_to=${encodeURIComponent(returnTo)}`;
    return c.html(
      renderHtmlPage(
        "Sign in — Micropub CMS",
        `<h1>Sign in</h1>
        <p>Sign in with your GitHub account to manage sites, access tokens, and IndieAuth approvals.</p>
        <p><a href="${escapeHtml(authorizeHref)}">Sign in with GitHub</a></p>`,
      ),
    );
  });

  app.get("/auth/github", async (c) => {
    const config = parseConfig(c.env);
    const returnTo = sanitizeReturnTo(c.req.query("return_to"));
    const state = randomHex(16);
    await setOAuthStateCookie(c, state, returnTo, config);

    const redirectUri = `${config.serverBaseUrl}/auth/github/callback`;
    const url = deps.githubClient.buildAuthorizeUrl({
      clientId: config.githubClientId,
      redirectUri,
      state,
    });
    return c.redirect(url, 302);
  });

  app.get("/auth/github/callback", async (c) => {
    const config = parseConfig(c.env);
    const code = c.req.query("code");
    const state = c.req.query("state");
    const storedState = await readAndClearOAuthStateCookie(c, config);

    if (!code || !state || !storedState || !timingSafeEqual(state, storedState.state)) {
      return c.html(
        renderHtmlPage("Login failed", "<h1>Login failed</h1><p>Invalid or expired OAuth state.</p>"),
        400,
      );
    }

    const redirectUri = `${config.serverBaseUrl}/auth/github/callback`;
    let profile;
    try {
      profile = await deps.githubClient.exchangeCodeForUser({
        code,
        clientId: config.githubClientId,
        clientSecret: config.githubClientSecret,
        redirectUri,
      });
    } catch (error) {
      return c.html(
        renderHtmlPage(
          "Login failed",
          `<h1>GitHub sign-in failed</h1><p>${escapeHtml(error instanceof Error ? error.message : "OAuth error")}</p>`,
        ),
        401,
      );
    }

    const loginLower = profile.login.toLowerCase();
    if (
      config.allowedGitHubUsers.length > 0 &&
      !config.allowedGitHubUsers.includes(loginLower)
    ) {
      return c.html(
        renderHtmlPage(
          "Access denied",
          "<h1>Access denied</h1><p>This GitHub account is not authorized for this instance.</p>",
        ),
        403,
      );
    }

    const userRepo = new D1UserRepository(c.env.DB);
    let user = await userRepo.findByIdentity("github", profile.id);

    if (!user) {
      const userCount = await userRepo.countUsers();
      if (userCount > 0) {
        return c.html(
          renderHtmlPage(
            "Access denied",
            "<h1>Access denied</h1><p>Public signups are disabled on this instance.</p>",
          ),
          403,
        );
      }

      user = await userRepo.createUserWithIdentity({
        username: profile.login,
        displayName: profile.name ?? null,
        email: profile.email ?? null,
        provider: "github",
        providerUserId: profile.id,
        providerUsername: profile.login,
      });
    }

    await setSessionCookie(c, user.id, config);
    return c.redirect(sanitizeReturnTo(storedState.returnTo), 302);
  });

  app.post("/admin/logout", (c) => {
    const config = parseConfig(c.env);
    clearSessionCookie(c, config);
    return c.redirect("/login", 302);
  });

  app.get("/admin", requireAdminSession, (c) => {
    const user = c.get("sessionUser");
    return c.html(
      renderHtmlPage(
        "Admin — Micropub CMS",
        `<nav>
          <a href="/admin"><strong>Micropub CMS</strong></a>
          <a href="/admin/sites">Sites</a>
          <a href="/admin/tokens">Tokens</a>
          <form method="post" action="/admin/logout"><button type="submit">Log out</button></form>
        </nav>
        <h1>Signed in as ${escapeHtml(user.username)}</h1>
        <p class="muted">Manage your publishing sites and scoped Micropub access tokens.</p>
        <ul>
          <li><a href="/admin/sites">Manage Sites</a></li>
          <li><a href="/admin/tokens">Manage Access Tokens</a></li>
        </ul>`,
      ),
    );
  });

  app.get("/admin/sites", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const sites = await siteRepo.listByUser(user.id);

    if (prefersJson(c)) {
      return c.json({ sites });
    }

    const siteCards = sites
      .map(
        (site) => `<div class="card">
          <h3>${escapeHtml(site.name)} ${site.isDefault ? "<code>default</code>" : ""}</h3>
          <form method="post" action="/admin/sites/${escapeHtml(site.id)}">
            <label>Name <input name="name" value="${escapeHtml(site.name)}" required /></label>
            <label>Site URL <input name="site_url" value="${escapeHtml(site.siteUrl)}" required /></label>
            <label>Media Base URL (optional) <input name="media_base_url" value="${escapeHtml(site.mediaBaseUrl ?? "")}" /></label>
            <label>Deploy Webhook URL (optional) <input name="deploy_webhook_url" value="${escapeHtml(site.deployWebhookUrl ?? "")}" /></label>
            <button type="submit">Save Changes</button>
          </form>
          ${
            !site.isDefault
              ? `<form method="post" action="/admin/sites/${escapeHtml(site.id)}/default"><button type="submit">Set as Default</button></form>`
              : ""
          }
        </div>`,
      )
      .join("\n");

    return c.html(
      renderHtmlPage(
        "Sites — Micropub CMS",
        `<nav>
          <a href="/admin"><strong>Micropub CMS</strong></a>
          <a href="/admin/sites">Sites</a>
          <a href="/admin/tokens">Tokens</a>
          <form method="post" action="/admin/logout"><button type="submit">Log out</button></form>
        </nav>
        <h1>Sites</h1>
        ${siteCards || '<p class="muted">No sites configured yet.</p>'}
        <div class="card">
          <h2>Add Site</h2>
          <form method="post" action="/admin/sites">
            <label>Name <input name="name" placeholder="My Blog" required /></label>
            <label>Site URL <input name="site_url" placeholder="https://example.com" required /></label>
            <label>Media Base URL (optional) <input name="media_base_url" placeholder="https://media.example.com" /></label>
            <label>Deploy Webhook URL (optional) <input name="deploy_webhook_url" placeholder="https://api.cloudflare.com/..." /></label>
            <label><input type="checkbox" name="is_default" value="true" style="width:auto" /> Make default site</label>
            <button type="submit">Create Site</button>
          </form>
        </div>`,
      ),
    );
  });

  app.post("/admin/sites", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    try {
      const site = await siteRepo.create(user.id, {
        name: String(body.name ?? ""),
        siteUrl: String(body.site_url ?? body.siteUrl ?? ""),
        slug: typeof body.slug === "string" ? body.slug : undefined,
        mediaBaseUrl:
          typeof body.media_base_url === "string"
            ? body.media_base_url
            : typeof body.mediaBaseUrl === "string"
              ? body.mediaBaseUrl
              : null,
        deployWebhookUrl:
          typeof body.deploy_webhook_url === "string"
            ? body.deploy_webhook_url
            : typeof body.deployWebhookUrl === "string"
              ? body.deployWebhookUrl
              : null,
        isDefault: body.is_default === true || body.is_default === "true" || body.isDefault === true,
      });

      if (isJsonBody || prefersJson(c)) {
        return c.json({ site }, 201);
      }
      return c.redirect("/admin/sites", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      if (isJsonBody || prefersJson(c)) {
        return c.json({ error: "invalid_request", error_description: message }, 400);
      }
      return c.html(renderHtmlPage("Site error", `<h1>Invalid site</h1><p>${escapeHtml(message)}</p>`), 400);
    }
  });

  app.post("/admin/sites/:id", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const siteId = c.req.param("id");
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    try {
      const updated = await siteRepo.update(siteId, user.id, {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(body.site_url !== undefined || body.siteUrl !== undefined
          ? { siteUrl: String(body.site_url ?? body.siteUrl) }
          : {}),
        ...(body.media_base_url !== undefined || body.mediaBaseUrl !== undefined
          ? {
              mediaBaseUrl:
                (body.media_base_url ?? body.mediaBaseUrl) === null
                  ? null
                  : String(body.media_base_url ?? body.mediaBaseUrl),
            }
          : {}),
        ...(body.deploy_webhook_url !== undefined || body.deployWebhookUrl !== undefined
          ? {
              deployWebhookUrl:
                (body.deploy_webhook_url ?? body.deployWebhookUrl) === null
                  ? null
                  : String(body.deploy_webhook_url ?? body.deployWebhookUrl),
            }
          : {}),
        ...(body.is_default !== undefined || body.isDefault !== undefined
          ? { isDefault: body.is_default === true || body.is_default === "true" || body.isDefault === true }
          : {}),
      });

      if (!updated) {
        return c.json({ error: "not_found" }, 404);
      }
      if (isJsonBody || prefersJson(c)) {
        return c.json({ site: updated }, 200);
      }
      return c.redirect("/admin/sites", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      return c.json({ error: "invalid_request", error_description: message }, 400);
    }
  });

  app.post("/admin/sites/:id/default", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const updated = await siteRepo.setDefault(c.req.param("id"), user.id);
    if (!updated) {
      return c.json({ error: "not_found" }, 404);
    }
    if (prefersJson(c)) {
      return c.json({ site: updated }, 200);
    }
    return c.redirect("/admin/sites", 303);
  });

  app.get("/admin/tokens", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const tokenRepo = new D1TokenRepository(c.env.DB);
    const siteRepo = new D1SiteRepository(c.env.DB);
    const [tokens, sites] = await Promise.all([
      tokenRepo.listByUser(user.id),
      siteRepo.listByUser(user.id),
    ]);

    if (prefersJson(c)) {
      return c.json({ tokens });
    }

    const siteNameById = new Map(sites.map((s) => [s.id, s.name]));
    const rows = tokens
      .map((t) => {
        const siteLabel = t.siteId ? siteNameById.get(t.siteId) ?? t.siteId : "All sites";
        const statusLabel = t.revokedAt ? `Revoked (${t.revokedAt})` : "Active";
        return `<div class="card">
          <strong>${escapeHtml(t.name)}</strong> — <code>${escapeHtml(t.scopes.join(" "))}</code>
          <div class="muted">Site: ${escapeHtml(siteLabel)} · Status: ${escapeHtml(statusLabel)}</div>
          ${
            !t.revokedAt
              ? `<form method="post" action="/admin/tokens/${escapeHtml(t.id)}/revoke"><button type="submit">Revoke</button></form>`
              : ""
          }
        </div>`;
      })
      .join("\n");

    const siteOptions = [
      `<option value="">All sites (use default / mp-destination)</option>`,
      ...sites.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.siteUrl)})</option>`),
    ].join("");

    return c.html(
      renderHtmlPage(
        "Tokens — Micropub CMS",
        `<nav>
          <a href="/admin"><strong>Micropub CMS</strong></a>
          <a href="/admin/sites">Sites</a>
          <a href="/admin/tokens">Tokens</a>
          <form method="post" action="/admin/logout"><button type="submit">Log out</button></form>
        </nav>
        <h1>Access Tokens</h1>
        <div class="card">
          <h2>Mint Access Token</h2>
          <form method="post" action="/admin/tokens">
            <label>Name <input name="name" placeholder="OutPost Mac" required /></label>
            <label>Scopes (space-separated) <input name="scopes" value="create update delete media read draft" required /></label>
            <label>Pin to Site (optional) <select name="site_id">${siteOptions}</select></label>
            <button type="submit">Mint Token</button>
          </form>
        </div>
        ${rows || '<p class="muted">No access tokens minted yet.</p>'}`,
      ),
    );
  });

  app.post("/admin/tokens", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const tokenRepo = new D1TokenRepository(c.env.DB);
    const siteRepo = new D1SiteRepository(c.env.DB);
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    const name = String(body.name ?? "").trim();
    const rawScopes = Array.isArray(body.scopes)
      ? body.scopes.map(String)
      : String(body.scopes ?? "");
    const scopes = normalizeScopes(rawScopes);
    const rawSiteId =
      typeof body.site_id === "string"
        ? body.site_id.trim()
        : typeof body.siteId === "string"
          ? body.siteId.trim()
          : "";
    const siteId = rawSiteId || null;

    if (siteId) {
      const site = await siteRepo.findByIdForUser(siteId, user.id);
      if (!site) {
        return c.json({ error: "invalid_request", error_description: "Unknown site_id" }, 400);
      }
    }

    try {
      const { record, plaintext } = await tokenRepo.mintToken({
        userId: user.id,
        siteId,
        name,
        scopes,
      });

      if (isJsonBody || prefersJson(c)) {
        return c.json({ token: plaintext, record }, 201);
      }

      return c.html(
        renderHtmlPage(
          "Token Minted — Micropub CMS",
          `<h1>Token Created</h1>
          <p>Copy this token now — it will not be shown again:</p>
          <p><code>${escapeHtml(plaintext)}</code></p>
          <p><a href="/admin/tokens">Back to Access Tokens</a></p>`,
        ),
        201,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid token request";
      return c.json({ error: "invalid_request", error_description: message }, 400);
    }
  });

  app.post("/admin/tokens/:id/revoke", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const tokenRepo = new D1TokenRepository(c.env.DB);
    const revoked = await tokenRepo.revoke(c.req.param("id"), user.id);
    if (!revoked) {
      return c.json({ error: "not_found" }, 404);
    }
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    return c.redirect("/admin/tokens", 303);
  });

  return app;
}
