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
  requireSuperAdmin,
  revokeCurrentSession,
  sanitizeReturnTo,
  setOAuthStateCookie,
  setSessionCookie,
  verifyAdminCsrfToken,
  wantsJsonResponse,
} from "../auth/session";
import {
  normalizeScopes,
  SUPPORTED_TOKEN_SCOPES,
  type AccessTokenRecord,
} from "../auth/token-repo";
import { getAppConfig, getAppRepos, type AppEnv } from "../context";
import { randomHex, timingSafeEqual } from "../crypto";
import { buildMediaUrl } from "../media/media-service";
import { handleRuleError, RESERVED_HANDLES } from "../sites/handle";
import { assertSiteUrlIsNotServer, type SiteRecord } from "../sites/site-repo";
import {
  renderAdminMediaPage,
  renderAdminOverviewPage,
  renderAdminPostDetailPage,
  renderAdminPostsPage,
  renderAdminSettingsPage,
  renderAdminSitesPage,
  renderAdminTokensPage,
  renderErrorPage,
  renderLoginPage,
  renderMintedTokenPage,
  resolveNotice,
  type TokenStatusFilter,
} from "../ui";

export interface AdminRouteDeps {
  githubClient: GitHubOAuthClient;
}

function parseTokenStatusFilter(raw: string | undefined): TokenStatusFilter {
  if (raw === "active" || raw === "revoked") return raw;
  return "all";
}

const VIEWER_POSTS_PER_PAGE = 25;
const VIEWER_MEDIA_PER_PAGE = 48;

function parsePageNumber(raw: string | undefined): number {
  const page = Number.parseInt(raw ?? "1", 10);
  const maxPage = Math.floor(
    Number.MAX_SAFE_INTEGER / Math.max(VIEWER_POSTS_PER_PAGE, VIEWER_MEDIA_PER_PAGE),
  );
  return Number.isSafeInteger(page) && page > 0 && page <= maxPage ? page : 1;
}

async function viewerNotFound(c: Context<AppEnv>, what: string, backHref: string) {
  if (prefersJson(c)) {
    return c.json({ error: "not_found" }, 404);
  }
  const config = getAppConfig(c);
  const csrfToken = await createAdminCsrfToken(c.get("sessionUser").id, config);
  return c.html(
    renderErrorPage({
      heading: `${what} not found`,
      message: `That ${what.toLowerCase()} does not exist or belongs to another account.`,
      backHref,
      backLabel: "Back",
      showNav: true,
      csrfToken,
    }),
    404,
  );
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
          backLabel: "Back to sign in",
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
          backLabel: "Back to sign in",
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
          backLabel: "Back to sign in",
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
            backLabel: "Back to sign in",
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
    const { sites: siteRepo, tokens: tokenRepo } = getAppRepos(c);
    const [sites, tokens, csrfToken] = await Promise.all([
      siteRepo.listByUser(user.id),
      tokenRepo.listByUser(user.id),
      createAdminCsrfToken(user.id, config),
    ]);
    return c.html(
      renderAdminOverviewPage({
        username: user.username,
        serverBaseUrl: config.serverBaseUrl,
        sites,
        tokens,
        csrfToken,
        notice: resolveNotice(c.req.query("notice")),
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/settings/", requireAdminSession, requireSuperAdmin, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const [csrfToken, users] = await Promise.all([
      createAdminCsrfToken(user.id, config),
      getAppRepos(c).users.listUsersWithStats(),
    ]);
    return c.html(
      renderAdminSettingsPage({
        username: user.username,
        csrfToken,
        notice: resolveNotice(c.req.query("notice")),
        users,
      }),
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
    return c.html(
      renderAdminSitesPage({
        sites,
        csrfToken,
        serverHost: new URL(config.serverBaseUrl).host,
        serverBaseUrl: config.serverBaseUrl,
        notice: resolveNotice(c.req.query("notice")),
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/sites/handle-availability", requireAdminSession, async (c) => {
    const handle = (c.req.query("handle") ?? "").trim();
    const excludeId = c.req.query("exclude") ?? "";
    let status: "available" | "taken" | "reserved" | "invalid";
    if (RESERVED_HANDLES.has(handle)) {
      status = "reserved";
    } else if (handleRuleError(handle)) {
      status = "invalid";
    } else {
      const existing = await getAppRepos(c).sites.findByHandle(handle);
      status = existing && existing.id !== excludeId ? "taken" : "available";
    }
    return c.json({ handle, status });
  });

  app.post("/admin/sites", requireAdminSession, requireAdminCsrf, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    const nameInput = String(body.name ?? "");
    const handleInput =
      typeof body.handle === "string"
        ? body.handle
        : typeof body.slug === "string"
          ? body.slug
          : undefined;
    const siteUrlInput = String(body.site_url ?? body.siteUrl ?? "");
    const rawMediaBase =
      typeof body.media_base_url === "string"
        ? body.media_base_url
        : typeof body.mediaBaseUrl === "string"
          ? body.mediaBaseUrl
          : null;
    const rawDeployHook =
      typeof body.deploy_webhook_url === "string"
        ? body.deploy_webhook_url
        : typeof body.deployWebhookUrl === "string"
          ? body.deployWebhookUrl
          : null;
    const isDefault =
      body.is_default === true || body.is_default === "true" || body.isDefault === true;

    try {
      assertSiteUrlIsNotServer(siteUrlInput, config.serverBaseUrl);
      const site = await siteRepo.create(user.id, {
        name: nameInput,
        siteUrl: siteUrlInput,
        slug: handleInput,
        mediaBaseUrl: rawMediaBase,
        deployWebhookUrl: rawDeployHook,
        isDefault,
      });

      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site }, 201);
      }
      return c.redirect("/admin/sites?notice=site_created", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ error: "invalid_request", error_description: message }, 400);
      }
      const [sites, csrfToken] = await Promise.all([
        siteRepo.listByUser(user.id),
        createAdminCsrfToken(user.id, config),
      ]);
      return c.html(
        renderAdminSitesPage({
          sites,
          csrfToken,
          serverHost: new URL(config.serverBaseUrl).host,
          serverBaseUrl: config.serverBaseUrl,
          createError: message,
          createValues: {
            name: nameInput,
            handle: handleInput ?? "",
            siteUrl: siteUrlInput,
            mediaBaseUrl: rawMediaBase ?? "",
            deployWebhookUrl: rawDeployHook ?? "",
            isDefault,
          },
          showSettings: user.role === "super_admin",
        }),
        400,
      );
    }
  });

  app.post("/admin/sites/:id", requireAdminSession, requireAdminCsrf, async (c) => {
    const config = getAppConfig(c);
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
      if (body.site_url !== undefined || body.siteUrl !== undefined) {
        assertSiteUrlIsNotServer(String(body.site_url ?? body.siteUrl), config.serverBaseUrl);
      }
      const updated = await siteRepo.update(siteId, user.id, {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(body.handle !== undefined || body.slug !== undefined
          ? { slug: String(body.handle ?? body.slug) }
          : {}),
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
          backLabel: "Back to sites",
        });
      }
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site: updated }, 200);
      }
      return c.redirect("/admin/sites?notice=site_updated", 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ error: "invalid_request", error_description: message }, 400);
      }
      const [sites, csrfToken] = await Promise.all([
        siteRepo.listByUser(user.id),
        createAdminCsrfToken(user.id, config),
      ]);
      return c.html(
        renderAdminSitesPage({
          sites,
          csrfToken,
          serverHost: new URL(config.serverBaseUrl).host,
          serverBaseUrl: config.serverBaseUrl,
          editingSiteId: siteId,
          editError: message,
          editValues: {
            name: String(body.name ?? ""),
            handle: String(
              body.handle ?? body.slug ?? sites.find((s) => s.id === siteId)?.slug ?? "",
            ),
            siteUrl: String(body.site_url ?? body.siteUrl ?? ""),
            mediaBaseUrl:
              hasMediaBaseUrl && rawMediaBaseUrl !== null ? String(rawMediaBaseUrl) : "",
            deployWebhookUrl:
              hasDeployWebhookUrl && rawDeployWebhookUrl !== null
                ? String(rawDeployWebhookUrl)
                : "",
          },
          showSettings: user.role === "super_admin",
        }),
        400,
      );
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
        backLabel: "Back to sites",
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
        backLabel: "Back to sites",
      });
    }
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return c.redirect("/admin/sites?notice=site_deleted", 303);
  };

  app.post("/admin/sites/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteSite);
  app.delete("/admin/sites/:id", requireAdminSession, requireAdminCsrf, handleDeleteSite);

  app.get("/admin/sites/:id/posts", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { sites: siteRepo, posts: postRepo } = getAppRepos(c);
    const site = await siteRepo.findByIdForUser(c.req.param("id"), user.id);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");

    const page = parsePageNumber(c.req.query("page"));
    const { items, total } = await postRepo.list(site.id, {
      limit: VIEWER_POSTS_PER_PAGE,
      offset: (page - 1) * VIEWER_POSTS_PER_PAGE,
      includeDrafts: true,
      includeDeleted: true,
    });
    const paging = {
      page,
      totalPages: Math.max(1, Math.ceil(total / VIEWER_POSTS_PER_PAGE)),
      total,
    };
    if (page > paging.totalPages && !prefersJson(c)) {
      return c.redirect(
        `/admin/sites/${encodeURIComponent(site.id)}/posts?page=${paging.totalPages}`,
        302,
      );
    }

    if (prefersJson(c)) {
      return c.json({ site, posts: items, paging });
    }
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminPostsPage({
        site,
        posts: items,
        paging,
        csrfToken,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/sites/:id/posts/:postId", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { sites: siteRepo, posts: postRepo } = getAppRepos(c);
    const site = await siteRepo.findByIdForUser(c.req.param("id"), user.id);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");

    const post = await postRepo.findById(c.req.param("postId"));
    if (!post || post.siteId !== site.id) {
      return viewerNotFound(c, "Post", `/admin/sites/${site.id}/posts`);
    }

    if (prefersJson(c)) {
      return c.json({ site, post });
    }
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminPostDetailPage({
        site,
        post,
        csrfToken,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/sites/:id/media", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { sites: siteRepo, media: mediaRepo } = getAppRepos(c);
    const site = await siteRepo.findByIdForUser(c.req.param("id"), user.id);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");

    const page = parsePageNumber(c.req.query("page"));
    const { items, total } = await mediaRepo.list(site.id, {
      limit: VIEWER_MEDIA_PER_PAGE,
      offset: (page - 1) * VIEWER_MEDIA_PER_PAGE,
    });
    const assets = items.map((asset) => ({
      id: asset.id,
      url: buildMediaUrl(site, config.mediaBaseUrl, asset.r2Key),
      filename: asset.filename,
      contentType: asset.contentType,
      sizeBytes: asset.sizeBytes,
      createdAt: asset.createdAt,
    }));
    const paging = {
      page,
      totalPages: Math.max(1, Math.ceil(total / VIEWER_MEDIA_PER_PAGE)),
      total,
    };
    if (page > paging.totalPages && !prefersJson(c)) {
      return c.redirect(
        `/admin/sites/${encodeURIComponent(site.id)}/media?page=${paging.totalPages}`,
        302,
      );
    }

    if (prefersJson(c)) {
      return c.json({ site, assets, paging });
    }
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminMediaPage({
        site,
        assets,
        paging,
        csrfToken,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  const siteTokensPath = (siteId: string) => `/admin/sites/${encodeURIComponent(siteId)}/tokens`;

  /** Validates and mints a token for a Site, answering JSON or the site Tokens page. */
  const mintForSite = async (
    c: Context<AppEnv>,
    site: SiteRecord,
    input: { name: string; scopes: string[]; isJsonBody: boolean },
  ): Promise<Response> => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const { name, scopes, isJsonBody } = input;

    const renderError = async (message: string) => {
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ error: "invalid_request", error_description: message }, 400);
      }
      const [tokens, csrfToken] = await Promise.all([
        tokenRepo.listByUser(user.id),
        createAdminCsrfToken(user.id, config),
      ]);
      return c.html(
        renderAdminTokensPage({
          site,
          tokens: tokens.filter((t) => t.siteId === site.id),
          csrfToken,
          mintError: message,
          mintValues: { name, scopes },
          showSettings: user.role === "super_admin",
        }),
        400,
      );
    };

    const unsupportedScopes = scopes.filter((scope) => !SUPPORTED_TOKEN_SCOPES.has(scope));
    if (unsupportedScopes.length > 0) {
      return renderError(`Unsupported scope(s): ${unsupportedScopes.join(", ")}`);
    }

    try {
      const { record, plaintext } = await tokenRepo.mintToken({
        userId: user.id,
        siteId: site.id,
        name,
        scopes,
      });

      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ token: plaintext, record }, 201);
      }

      const csrfToken = await createAdminCsrfToken(user.id, config);
      return c.html(
        renderMintedTokenPage({
          plaintext,
          record,
          siteLabel: site.name,
          backHref: siteTokensPath(site.id),
          csrfToken,
          showSettings: user.role === "super_admin",
        }),
        201,
      );
    } catch (error) {
      return renderError(error instanceof Error ? error.message : "Invalid token request");
    }
  };

  const readMintBody = async (c: Context<AppEnv>) => {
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
    const rawSiteValue = firstValue(body.site_id) ?? firstValue(body.siteId);
    return {
      isJsonBody,
      name,
      scopes: normalizeScopes(rawScopes),
      rawSiteId: typeof rawSiteValue === "string" ? rawSiteValue.trim() : "",
    };
  };

  app.get("/admin/sites/:id/tokens", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { sites: siteRepo, tokens: tokenRepo } = getAppRepos(c);
    const site = await siteRepo.findByIdForUser(c.req.param("id"), user.id);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");

    const tokens = (await tokenRepo.listByUser(user.id)).filter((t) => t.siteId === site.id);
    if (prefersJson(c)) {
      return c.json({ site, tokens });
    }

    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminTokensPage({
        site,
        tokens,
        csrfToken,
        statusFilter: parseTokenStatusFilter(c.req.query("status")),
        notice: resolveNotice(c.req.query("notice")),
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.post("/admin/sites/:id/tokens", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const site = await getAppRepos(c).sites.findByIdForUser(c.req.param("id"), user.id);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");
    // The Site comes from the path; any `site_id` in the body is ignored.
    const { isJsonBody, name, scopes } = await readMintBody(c);
    return mintForSite(c, site, { name, scopes, isJsonBody });
  });

  app.get("/admin/tokens", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const { tokens: tokenRepo, sites: siteRepo } = getAppRepos(c);

    if (prefersJson(c)) {
      return c.json({ tokens: await tokenRepo.listByUser(user.id) });
    }

    const sites = await siteRepo.listByUser(user.id);
    const target = sites.find((s) => s.isDefault) ?? sites[0];
    if (!target) return c.redirect("/admin/sites", 302);

    const query = new URLSearchParams();
    for (const key of ["status", "notice"]) {
      const value = c.req.query(key);
      if (value) query.set(key, value);
    }
    const search = query.toString();
    return c.redirect(`${siteTokensPath(target.id)}${search ? `?${search}` : ""}`, 302);
  });

  app.post("/admin/tokens", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const { isJsonBody, name, scopes, rawSiteId } = await readMintBody(c);
    const site = rawSiteId ? await getAppRepos(c).sites.findByIdForUser(rawSiteId, user.id) : null;
    if (!site) {
      const unsupportedScopes = scopes.filter((scope) => !SUPPORTED_TOKEN_SCOPES.has(scope));
      const message =
        unsupportedScopes.length > 0
          ? `Unsupported scope(s): ${unsupportedScopes.join(", ")}`
          : rawSiteId
            ? "Unknown site_id"
            : "site_id is required";
      return adminMutationError(c, {
        status: 400,
        isJsonBody,
        error: "invalid_request",
        message,
        heading: "Could not create access token",
        backHref: "/admin/sites",
        backLabel: "Back to sites",
      });
    }
    return mintForSite(c, site, { name, scopes, isJsonBody });
  });

  /** Where to send the browser after revoking or deleting a token. */
  const tokenReturnPath = (token: AccessTokenRecord | null, notice: string) =>
    token?.siteId
      ? `${siteTokensPath(token.siteId)}?notice=${notice}`
      : `/admin/sites?notice=${notice}`;

  const tokenNotFound = (c: Context<AppEnv>) =>
    adminMutationError(c, {
      status: 404,
      error: "not_found",
      heading: "Access token not found",
      backHref: "/admin/sites",
      backLabel: "Back to sites",
    });

  app.post("/admin/tokens/:id/revoke", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const token = await tokenRepo.findByIdForUser(c.req.param("id"), user.id);
    if (!token || !(await tokenRepo.revoke(token.id, user.id))) {
      return tokenNotFound(c);
    }
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    return c.redirect(tokenReturnPath(token, "token_revoked"), 303);
  });

  const handleDeleteToken = async (c: Context<AppEnv>) => {
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const token = await tokenRepo.findByIdForUser(c.req.param("id") ?? "", user.id);
    if (!token || !(await tokenRepo.delete(token.id, user.id))) {
      return tokenNotFound(c);
    }
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return c.redirect(tokenReturnPath(token, "token_deleted"), 303);
  };

  app.post("/admin/tokens/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteToken);
  app.delete("/admin/tokens/:id", requireAdminSession, requireAdminCsrf, handleDeleteToken);

  return app;
}
