import { Hono, type Context } from "hono";
import type { GitHubOAuthClient } from "../auth/github";
import {
  adminCsrfForbiddenResponse,
  clearSessionCookie,
  createAdminCsrfToken,
  extractAdminCsrfToken,
  getSessionUser,
  noStoreHeaders,
  prefersJson,
  readAndClearOAuthStateCookie,
  requireAdminCsrf,
  requireAdminSession,
  revokeCurrentSession,
  sanitizeReturnTo,
  setOAuthStateCookie,
  setSessionCookie,
  verifyAdminCsrfToken,
  wantsJsonResponse,
} from "../auth/session";
import { normalizeScopes, SUPPORTED_TOKEN_SCOPES, TOKEN_SCOPES } from "../auth/token-repo";
import { getAppConfig, getAppRepos, type AppEnv } from "../context";
import { randomHex, timingSafeEqual } from "../crypto";
import { escapeHtml, renderErrorPage, renderHtmlPage, renderLoginPage, resolveNotice } from "../ui";

export interface AdminRouteDeps {
  githubClient: GitHubOAuthClient;
}

function csrfInput(csrfToken: string): string {
  return `<input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />`;
}

function renderAdminNav(csrfToken: string): string {
  return `<nav>
          <a href="/admin"><strong>Micropub CMS</strong></a>
          <a href="/admin/sites">Sites</a>
          <a href="/admin/tokens">Tokens</a>
          <form method="post" action="/admin/logout">${csrfInput(csrfToken)}<button type="submit">Log out</button></form>
        </nav>`;
}

async function adminMutationError(
  c: Context<AppEnv>,
  options: {
    status: 400 | 404;
    isJsonBody?: boolean;
    error: string;
    message?: string;
    heading: string;
    backHref: string;
    backLabel: string;
  },
): Promise<Response> {
  if (wantsJsonResponse(c, options.isJsonBody ?? false)) {
    return c.json(
      options.message
        ? { error: options.error, error_description: options.message }
        : { error: options.error },
      options.status,
    );
  }
  const config = getAppConfig(c);
  const user = c.get("sessionUser");
  const csrfToken = await createAdminCsrfToken(user.id, config);
  return c.html(
    renderErrorPage({
      heading: options.heading,
      message: options.message ?? "The requested item could not be found.",
      backHref: options.backHref,
      backLabel: options.backLabel,
      showNav: true,
      csrfToken,
    }),
    options.status,
  );
}

export function createAdminRoutes(deps: AdminRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/admin", noStoreHeaders);
  app.use("/admin/*", noStoreHeaders);
  app.use("/login", noStoreHeaders);
  app.use("/auth/github", noStoreHeaders);
  app.use("/auth/github/*", noStoreHeaders);

  app.get("/login", async (c) => {
    const config = getAppConfig(c);
    const returnTo = sanitizeReturnTo(c.req.query("return_to"));
    const existingUser = await getSessionUser(c, config);
    if (existingUser) {
      return c.redirect(returnTo, 302);
    }

    const authorizeHref = `/auth/github?return_to=${encodeURIComponent(returnTo)}`;
    const notice = resolveNotice(c.req.query("notice"));
    return c.html(renderLoginPage({ authorizeHref, notice }));
  });

  app.get("/auth/github", async (c) => {
    const config = getAppConfig(c);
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
    const config = getAppConfig(c);
    const code = c.req.query("code");
    const state = c.req.query("state");
    const storedState = await readAndClearOAuthStateCookie(c, config);

    if (!code || !state || !storedState || !timingSafeEqual(state, storedState.state)) {
      return c.html(
        renderErrorPage({
          heading: "Sign-in failed",
          message: "Your sign-in session expired or was invalid. Please try again.",
          backHref: "/login",
          backLabel: "Back to Sign In",
        }),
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
      console.error("GitHub OAuth exchange error:", error);
      return c.html(
        renderErrorPage({
          heading: "GitHub sign-in failed",
          message: "Could not complete sign-in with GitHub. Please try again.",
          backHref: "/login",
          backLabel: "Back to Sign In",
        }),
        401,
      );
    }

    const loginLower = profile.login.toLowerCase();
    if (!config.allowedGitHubUsers.includes(loginLower)) {
      return c.html(
        renderErrorPage({
          heading: "Access denied",
          message: "This GitHub account is not authorized for this instance.",
          backHref: "/login",
          backLabel: "Back to Sign In",
        }),
        403,
      );
    }

    const userRepo = getAppRepos(c).users;
    let user = await userRepo.findByIdentity("github", profile.id);

    if (!user) {
      user = await userRepo.createInitialUserWithIdentity({
        username: profile.login,
        displayName: profile.name ?? null,
        email: profile.email ?? null,
        provider: "github",
        providerUserId: profile.id,
        providerUsername: profile.login,
      });
      if (!user) {
        return c.html(
          renderErrorPage({
            heading: "Access denied",
            message: "Public signups are disabled on this instance.",
            backHref: "/login",
            backLabel: "Back to Sign In",
          }),
          403,
        );
      }
    }

    await setSessionCookie(c, user.id, config);
    return c.redirect(sanitizeReturnTo(storedState.returnTo), 302);
  });

  app.post("/admin/logout", async (c) => {
    const config = getAppConfig(c);
    const user = await getSessionUser(c, config);
    if (user) {
      const csrfToken = await extractAdminCsrfToken(c);
      if (!(await verifyAdminCsrfToken(csrfToken, user.id, config))) {
        return adminCsrfForbiddenResponse(c);
      }
    }
    await revokeCurrentSession(c, config);
    return c.redirect("/login?notice=logged_out", 302);
  });

  app.post("/admin/logout-all", requireAdminSession, requireAdminCsrf, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    await getAppRepos(c).sessions.revokeAllForUser(user.id);
    clearSessionCookie(c, config);
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    return c.redirect("/login?notice=sessions_revoked", 302);
  });

  app.get("/admin", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderHtmlPage(
        "Admin — Micropub CMS",
        `${renderAdminNav(csrfToken)}
        <h1>Signed in as ${escapeHtml(user.username)}</h1>
        <p class="muted">Manage your publishing sites and scoped Micropub access tokens.</p>
        <ul>
          <li><a href="/admin/sites">Manage Sites</a></li>
          <li><a href="/admin/tokens">Manage Access Tokens</a></li>
        </ul>
        <form method="post" action="/admin/logout-all">${csrfInput(csrfToken)}<button type="submit">Sign out all sessions</button></form>`,
      ),
    );
  });

  app.get("/admin/sites", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const sites = await siteRepo.listByUser(user.id);

    if (prefersJson(c)) {
      return c.json({ sites });
    }

    const csrfToken = await createAdminCsrfToken(user.id, config);
    const csrfField = csrfInput(csrfToken);

    const siteCards = sites
      .map(
        (site) => `<div class="card">
          <h3>${escapeHtml(site.name)} ${site.isDefault ? "<code>default</code>" : ""}</h3>
          <form method="post" action="/admin/sites/${escapeHtml(site.id)}">
            ${csrfField}
            <label>Name <input name="name" value="${escapeHtml(site.name)}" required /></label>
            <label>Site URL <input name="site_url" value="${escapeHtml(site.siteUrl)}" required /></label>
            <label>Media Base URL (optional) <input name="media_base_url" value="${escapeHtml(site.mediaBaseUrl ?? "")}" /></label>
            <label>Deploy Webhook URL (optional) <input name="deploy_webhook_url" value="${escapeHtml(site.deployWebhookUrl ?? "")}" /></label>
            <button type="submit">Save Changes</button>
          </form>
          <div class="token-actions">
            ${
              !site.isDefault
                ? `<form method="post" action="/admin/sites/${escapeHtml(site.id)}/default">${csrfField}<button type="submit">Set as Default</button></form>`
                : ""
            }
            <button type="button" class="danger" command="show-modal" commandfor="delete-site-${escapeHtml(site.id)}">Delete Site</button>
          </div>
          <dialog id="delete-site-${escapeHtml(site.id)}" aria-labelledby="delete-site-title-${escapeHtml(site.id)}">
            <h1 id="delete-site-title-${escapeHtml(site.id)}">Delete ${escapeHtml(site.name)}?</h1>
            <p>This permanently deletes <strong>${escapeHtml(site.name)}</strong> (${escapeHtml(site.siteUrl)}) and all posts belonging to it, and revokes any access tokens pinned exclusively to this site.</p>
            <div class="token-actions">
              <form method="dialog">
                <button type="submit" value="cancel" autofocus>Cancel</button>
              </form>
              <form method="post" action="/admin/sites/${escapeHtml(site.id)}/delete">
                ${csrfField}
                <button type="submit" class="danger">Delete Site</button>
              </form>
            </div>
          </dialog>
        </div>`,
      )
      .join("\n");

    return c.html(
      renderHtmlPage(
        "Sites — Micropub CMS",
        `${renderAdminNav(csrfToken)}
        <h1>Sites</h1>
        ${siteCards || '<p class="muted">No sites configured yet.</p>'}
        <div class="card">
          <h2>Add Site</h2>
          <form method="post" action="/admin/sites">
            ${csrfField}
            <label>Name <input name="name" placeholder="My Blog" required /></label>
            <label>Site URL <input name="site_url" placeholder="https://example.com" required /></label>
            <label>Media Base URL (optional) <input name="media_base_url" placeholder="https://media.example.com" /></label>
            <label>Deploy Webhook URL (optional) <input name="deploy_webhook_url" placeholder="https://api.cloudflare.com/..." /></label>
            <label><input type="checkbox" name="is_default" value="true" style="width:auto" /> Make default site</label>
            <button type="submit">Create Site</button>
          </form>
        </div>
        <script>
          if (!("commandForElement" in HTMLButtonElement.prototype)) {
            document.addEventListener("click", (event) => {
              const btn = event.target instanceof Element ? event.target.closest('button[command="show-modal"]') : null;
              if (!btn) return;
              const id = btn.getAttribute("commandfor");
              const dialog = id ? document.getElementById(id) : null;
              if (dialog instanceof HTMLDialogElement) dialog.showModal();
            });
          }
        </script>`,
      ),
    );
  });

  app.post("/admin/sites", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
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
        isDefault:
          body.is_default === true || body.is_default === "true" || body.isDefault === true,
      });

      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site }, 201);
      }
      return c.redirect("/admin/sites?notice=site_created", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      return adminMutationError(c, {
        status: 400,
        isJsonBody,
        error: "invalid_request",
        message,
        heading: "Invalid site details",
        backHref: "/admin/sites",
        backLabel: "Back to Sites",
      });
    }
  });

  app.post("/admin/sites/:id", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const siteId = c.req.param("id");
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    const hasMediaBaseUrl = body.media_base_url !== undefined || body.mediaBaseUrl !== undefined;
    const rawMediaBaseUrl =
      body.media_base_url !== undefined ? body.media_base_url : body.mediaBaseUrl;
    const hasDeployWebhookUrl =
      body.deploy_webhook_url !== undefined || body.deployWebhookUrl !== undefined;
    const rawDeployWebhookUrl =
      body.deploy_webhook_url !== undefined ? body.deploy_webhook_url : body.deployWebhookUrl;

    try {
      const updated = await siteRepo.update(siteId, user.id, {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(body.site_url !== undefined || body.siteUrl !== undefined
          ? { siteUrl: String(body.site_url ?? body.siteUrl) }
          : {}),
        ...(hasMediaBaseUrl
          ? {
              mediaBaseUrl: rawMediaBaseUrl === null ? null : String(rawMediaBaseUrl),
            }
          : {}),
        ...(hasDeployWebhookUrl
          ? {
              deployWebhookUrl: rawDeployWebhookUrl === null ? null : String(rawDeployWebhookUrl),
            }
          : {}),
        ...(body.is_default !== undefined || body.isDefault !== undefined
          ? {
              isDefault:
                body.is_default === true || body.is_default === "true" || body.isDefault === true,
            }
          : {}),
      });

      if (!updated) {
        return adminMutationError(c, {
          status: 404,
          isJsonBody,
          error: "not_found",
          heading: "Site not found",
          backHref: "/admin/sites",
          backLabel: "Back to Sites",
        });
      }
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site: updated }, 200);
      }
      return c.redirect("/admin/sites?notice=site_updated", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      return adminMutationError(c, {
        status: 400,
        isJsonBody,
        error: "invalid_request",
        message,
        heading: "Invalid site details",
        backHref: "/admin/sites",
        backLabel: "Back to Sites",
      });
    }
  });

  app.post("/admin/sites/:id/default", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const updated = await siteRepo.setDefault(c.req.param("id"), user.id);
    if (!updated) {
      return adminMutationError(c, {
        status: 404,
        error: "not_found",
        heading: "Site not found",
        backHref: "/admin/sites",
        backLabel: "Back to Sites",
      });
    }
    if (prefersJson(c)) {
      return c.json({ site: updated }, 200);
    }
    return c.redirect("/admin/sites?notice=site_default_updated", 303);
  });

  const handleDeleteSite = async (c: Context<AppEnv>) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const deleted = await siteRepo.delete(c.req.param("id") ?? "", user.id);
    if (!deleted) {
      return adminMutationError(c, {
        status: 404,
        error: "not_found",
        heading: "Site not found",
        backHref: "/admin/sites",
        backLabel: "Back to Sites",
      });
    }
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return c.redirect("/admin/sites?notice=site_deleted", 303);
  };

  app.post("/admin/sites/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteSite);
  app.delete("/admin/sites/:id", requireAdminSession, requireAdminCsrf, handleDeleteSite);

  app.get("/admin/tokens", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { tokens: tokenRepo, sites: siteRepo } = getAppRepos(c);
    const [tokens, sites] = await Promise.all([
      tokenRepo.listByUser(user.id),
      siteRepo.listByUser(user.id),
    ]);

    if (prefersJson(c)) {
      return c.json({ tokens });
    }

    const csrfToken = await createAdminCsrfToken(user.id, config);
    const csrfField = csrfInput(csrfToken);

    const formatTimeTag = (iso: string) =>
      `<time data-relative datetime="${escapeHtml(iso)}" title="${escapeHtml(iso)}">${escapeHtml(iso)}</time>`;

    const siteNameById = new Map(sites.map((s) => [s.id, s.name]));
    const rows = tokens
      .map((t) => {
        const siteLabel = t.siteId ? (siteNameById.get(t.siteId) ?? t.siteId) : "All sites";
        const statusHtml = t.revokedAt ? `Revoked (${formatTimeTag(t.revokedAt)})` : "Active";
        const lastSeenHtml = t.lastUsedAt ? formatTimeTag(t.lastUsedAt) : "Never";
        return `<div class="card">
          <strong>${escapeHtml(t.name)}</strong> — <code>${escapeHtml(t.scopes.join(" "))}</code>
          <div class="muted">Site: ${escapeHtml(siteLabel)} · Status: ${statusHtml}</div>
          <div class="muted">Last seen: ${lastSeenHtml} · Created: ${formatTimeTag(t.createdAt)}</div>
          <div class="token-actions">
            ${
              !t.revokedAt
                ? `<form method="post" action="/admin/tokens/${escapeHtml(t.id)}/revoke">${csrfField}<button type="submit">Revoke</button></form>`
                : ""
            }
            <form method="post" action="/admin/tokens/${escapeHtml(t.id)}/delete">${csrfField}<button type="submit" class="danger">Delete</button></form>
          </div>
        </div>`;
      })
      .join("\n");

    const siteOptions = [
      `<option value="">All sites (use default / mp-destination)</option>`,
      ...sites.map(
        (s) =>
          `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.siteUrl)})</option>`,
      ),
    ].join("");

    const scopeCheckboxes = TOKEN_SCOPES.map(
      (scope) => `<div class="checkbox-row">
              <input type="checkbox" id="scope-${escapeHtml(scope.value)}" name="scopes" value="${escapeHtml(scope.value)}" checked />
              <label for="scope-${escapeHtml(scope.value)}"><code>${escapeHtml(scope.value)}</code> — ${escapeHtml(scope.description)}</label>
            </div>`,
    ).join("\n");

    return c.html(
      renderHtmlPage(
        "Tokens — Micropub CMS",
        `${renderAdminNav(csrfToken)}
        <h1>Access Tokens</h1>
        <div class="card">
          <h2>Mint Access Token</h2>
          <form id="mint-token-form" method="post" action="/admin/tokens">
            ${csrfField}
            <label for="token-name">Name</label>
            <input id="token-name" name="name" placeholder="OutPost Mac" required />
            <fieldset class="scope-group" aria-describedby="scopes-error">
              <legend>Scopes</legend>
              ${scopeCheckboxes}
              <p id="scopes-error" class="field-error" role="status"></p>
            </fieldset>
            <label for="token-site">Pin to Site (optional)</label>
            <select id="token-site" name="site_id">${siteOptions}</select>
            <button type="submit">Mint Token</button>
          </form>
        </div>
        ${rows || '<p class="muted">No access tokens minted yet.</p>'}
        <script>
          (() => {
            const form = document.getElementById("mint-token-form");
            const group = form?.querySelector("fieldset.scope-group");
            const errorEl = document.getElementById("scopes-error");
            if (form && group && errorEl) {
              const checkboxes = Array.from(form.querySelectorAll('input[name="scopes"]'));

              form.addEventListener("submit", (event) => {
                const anyChecked = checkboxes.some((box) => box.checked);
                if (!anyChecked) {
                  event.preventDefault();
                  errorEl.textContent = "Select at least one scope.";
                  group.setAttribute("aria-invalid", "true");
                  checkboxes[0]?.focus();
                }
              });

              group.addEventListener("change", () => {
                if (checkboxes.some((box) => box.checked)) {
                  errorEl.textContent = "";
                  group.removeAttribute("aria-invalid");
                }
              });
            }

            const rtf =
              typeof Intl !== "undefined" && typeof Intl.RelativeTimeFormat === "function"
                ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
                : null;
            const dtf =
              typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function"
                ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
                : null;

            function formatRelative(iso) {
              const date = new Date(iso);
              if (Number.isNaN(date.getTime()) || !dtf) return iso;
              const formatted = dtf.format(date);
              if (!rtf) return formatted;
              try {
                const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000);
                const abs = Math.abs(diffSeconds);
                let rel;
                if (abs < 60) rel = rtf.format(diffSeconds, "second");
                else if (abs < 3600) rel = rtf.format(Math.round(diffSeconds / 60), "minute");
                else if (abs < 86400) rel = rtf.format(Math.round(diffSeconds / 3600), "hour");
                else if (abs < 2592000) rel = rtf.format(Math.round(diffSeconds / 86400), "day");
                else rel = rtf.format(Math.round(diffSeconds / 2592000), "month");
                return rel + " (" + formatted + ")";
              } catch {
                return formatted;
              }
            }

            document.querySelectorAll("time[data-relative][datetime]").forEach((el) => {
              const iso = el.getAttribute("datetime");
              if (iso) el.textContent = formatRelative(iso);
            });
          })();
        </script>`,
      ),
    );
  });

  app.post("/admin/tokens", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const { tokens: tokenRepo, sites: siteRepo } = getAppRepos(c);
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody({ all: true })) as Record<string, unknown>);

    const firstValue = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
    const name = String(firstValue(body.name) ?? "").trim();
    const rawScopes = Array.isArray(body.scopes)
      ? body.scopes.map(String)
      : typeof body.scopes === "string"
        ? body.scopes
        : "";
    const scopes = normalizeScopes(rawScopes);
    const unsupportedScopes = scopes.filter((scope) => !SUPPORTED_TOKEN_SCOPES.has(scope));
    if (unsupportedScopes.length > 0) {
      return adminMutationError(c, {
        status: 400,
        isJsonBody,
        error: "invalid_request",
        message: `Unsupported scope(s): ${unsupportedScopes.join(", ")}`,
        heading: "Invalid access token request",
        backHref: "/admin/tokens",
        backLabel: "Back to Access Tokens",
      });
    }

    const rawSiteValue = firstValue(body.site_id) ?? firstValue(body.siteId);
    const rawSiteId = typeof rawSiteValue === "string" ? rawSiteValue.trim() : "";
    const siteId = rawSiteId || null;

    if (siteId) {
      const site = await siteRepo.findByIdForUser(siteId, user.id);
      if (!site) {
        return adminMutationError(c, {
          status: 400,
          isJsonBody,
          error: "invalid_request",
          message: "Unknown site_id",
          heading: "Invalid access token request",
          backHref: "/admin/tokens",
          backLabel: "Back to Access Tokens",
        });
      }
    }

    try {
      const { record, plaintext } = await tokenRepo.mintToken({
        userId: user.id,
        siteId,
        name,
        scopes,
      });

      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ token: plaintext, record }, 201);
      }

      return c.html(
        renderHtmlPage(
          "Token Minted — Micropub CMS",
          `<h1>Token Created</h1>
          <p>Copy this token now — it will not be shown again:</p>
          <div class="card token-row">
            <code id="minted-token">${escapeHtml(plaintext)}</code>
            <span class="copy">
              <button type="button" class="copy-button" command="--copy" commandfor="minted-token">Copy token</button>
              <span class="tip" role="status"></span>
            </span>
          </div>
          <p><a href="/admin/tokens">Back to Access Tokens</a></p>
          <script>
            (() => {
              const timers = new WeakMap();
              let lastMessage = "";

              function report(button, ok) {
                const tip = button.nextElementSibling;
                if (!tip) return;
                clearTimeout(timers.get(button));
                button.removeAttribute("data-copied");
                button.removeAttribute("data-failed");
                let message = ok ? "Copied" : "Copy failed";
                if (message === lastMessage) message += "\u00A0";
                lastMessage = message;
                tip.textContent = "";
                void button.offsetWidth;
                button.setAttribute(ok ? "data-copied" : "data-failed", "");
                requestAnimationFrame(() => {
                  tip.textContent = message;
                });
                timers.set(
                  button,
                  setTimeout(() => {
                    button.removeAttribute("data-copied");
                    button.removeAttribute("data-failed");
                    tip.textContent = "";
                  }, 2000),
                );
              }

              async function copy(button, target) {
                const text = target.matches("input, textarea") ? target.value : target.innerText.trim();
                if (!text) return;
                try {
                  await navigator.clipboard.writeText(text);
                  report(button, true);
                } catch {
                  report(button, false);
                }
              }

              if ("CommandEvent" in window) {
                document.addEventListener(
                  "command",
                  (event) => {
                    if (event.command === "--copy" && event.source && event.target) {
                      copy(event.source, event.target);
                    }
                  },
                  true,
                );
              } else {
                document.addEventListener("click", (event) => {
                  if (event.defaultPrevented) return;
                  const button =
                    event.target instanceof Element ? event.target.closest('button[command="--copy"]') : null;
                  if (!button) return;
                  const targetId = button.getAttribute("commandfor");
                  const target = targetId ? document.getElementById(targetId) : null;
                  if (target) copy(button, target);
                });
              }
            })();
          </script>`,
        ),
        201,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid token request";
      return adminMutationError(c, {
        status: 400,
        isJsonBody,
        error: "invalid_request",
        message,
        heading: "Invalid access token request",
        backHref: "/admin/tokens",
        backLabel: "Back to Access Tokens",
      });
    }
  });

  app.post("/admin/tokens/:id/revoke", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const revoked = await tokenRepo.revoke(c.req.param("id"), user.id);
    if (!revoked) {
      return adminMutationError(c, {
        status: 404,
        error: "not_found",
        heading: "Access token not found",
        backHref: "/admin/tokens",
        backLabel: "Back to Access Tokens",
      });
    }
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    return c.redirect("/admin/tokens?notice=token_revoked", 303);
  });

  const handleDeleteToken = async (c: Context<AppEnv>) => {
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const deleted = await tokenRepo.delete(c.req.param("id") ?? "", user.id);
    if (!deleted) {
      return adminMutationError(c, {
        status: 404,
        error: "not_found",
        heading: "Access token not found",
        backHref: "/admin/tokens",
        backLabel: "Back to Access Tokens",
      });
    }
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return c.redirect("/admin/tokens?notice=token_deleted", 303);
  };

  app.post("/admin/tokens/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteToken);
  app.delete("/admin/tokens/:id", requireAdminSession, requireAdminCsrf, handleDeleteToken);

  return app;
}
