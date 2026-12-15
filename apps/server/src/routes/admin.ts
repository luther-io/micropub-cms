import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import type { GitHubOAuthClient } from "../auth/github";
import {
  adminCsrfForbiddenResponse,
  SESSION_COOKIE_NAME,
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
import {
  getAppConfig,
  getAppRepos,
  getImageProcessor,
  getMediaStore,
  getOriginalsStore,
  type AppEnv,
} from "../context";
import { randomHex, timingSafeEqual } from "../crypto";
import { finishLocationOptOut } from "../media/location";
import { backfillLocations } from "../media/location-backfill";
import {
  backfillSiteMediaAssets,
  buildMediaUrl,
  buildPublicMediaVariants,
} from "../media/media-service";
import { TYPE_PATH_PREFIXES } from "../posts/slug";
import type { PostType } from "../posts/types";
import { handleRuleError } from "../sites/handle";
import { SiteEditConflictError, type SiteRecord } from "../sites/site-repo";
import {
  renderAdminMediaPage,
  renderAdminSiteEditPage,
  renderAdminPostDetailPage,
  renderAdminPostsPage,
  renderAdminSettingsPage,
  renderAdminSitesPage,
  renderAdminTokensPage,
  renderErrorPage,
  renderLoginPage,
  renderMintedTokenPage,
  resolveNotice,
  type SiteFormValues,
  type TokenStatusFilter,
} from "../ui";
import { renderAdminSitePage, siteViewerPath } from "../ui/viewer-pages";
import { connection, saveConnection, verifyConnection } from "../syndication/account";
import {
  authorizeThreads,
  callbackPath,
  connectThreads,
  ThreadsRequestError,
  consumeAuthorization,
  threadsApp,
  threadsConnection,
  setThreadsEnabled,
  verifyThreads,
} from "../syndication/threads";
import { deliveries, deliverySummaries, retryDelivery } from "../syndication/dispatch";
import { publication, startWait } from "../syndication/publication";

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

function locationCursor(value: unknown): number {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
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
    status: 400 | 404 | 409;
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

    // A user created by an older Worker during a migration rollout may lack a
    // Super Admin, so restore one before opening the session.
    if (user.role !== "super_admin") {
      await userRepo.ensureSuperAdmin();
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

  app.get("/admin", requireAdminSession, (c) => {
    const query = new URL(c.req.url).search;
    return c.redirect(`/admin/sites${query}`, 302);
  });

  app.get("/admin/settings/", requireAdminSession, requireSuperAdmin, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const repos = getAppRepos(c);
    const [csrfToken, users, reservedHandles] = await Promise.all([
      createAdminCsrfToken(user.id, config),
      repos.users.listUsersWithStats(),
      repos.reservedHandles.list(),
    ]);
    let notice = resolveNotice(c.req.query("notice"));
    const reserved = c.req.query("reserved");
    if (reserved && reservedHandles.some(({ handle }) => handle === reserved)) {
      const site = await repos.sites.findByHandle(reserved);
      if (site) {
        notice = {
          tone: "info",
          text: `Handle reserved. The site ${site.name} already uses this handle and keeps working.`,
        };
      }
    }
    return c.html(
      renderAdminSettingsPage({
        username: user.username,
        csrfToken,
        notice,
        users,
        reservedHandles,
      }),
    );
  });

  app.post(
    "/admin/settings/reserved-handles/",
    requireAdminSession,
    requireSuperAdmin,
    requireAdminCsrf,
    async (c) => {
      const body = await c.req.parseBody();
      const handle = String(body.handle ?? "").trim();
      if (handleRuleError(handle)) {
        return c.redirect("/admin/settings/?notice=reserved_handle_invalid", 303);
      }
      if (!(await getAppRepos(c).reservedHandles.add(handle))) {
        return c.redirect("/admin/settings/?notice=reserved_handle_conflict", 303);
      }
      return c.redirect(
        `/admin/settings/?notice=reserved_handle_added&reserved=${encodeURIComponent(handle)}`,
        303,
      );
    },
  );

  app.post(
    "/admin/settings/reserved-handles/rename/",
    requireAdminSession,
    requireSuperAdmin,
    requireAdminCsrf,
    async (c) => {
      const body = await c.req.parseBody();
      const from = String(body.from ?? "").trim();
      const to = String(body.to ?? "").trim();
      if (handleRuleError(to)) {
        return c.redirect("/admin/settings/?notice=reserved_handle_invalid", 303);
      }
      const revision = String(body.revision ?? "");
      if (!(await getAppRepos(c).reservedHandles.rename(from, to, revision))) {
        return c.redirect("/admin/settings/?notice=reserved_handle_conflict", 303);
      }
      return c.redirect(
        `/admin/settings/?notice=reserved_handle_renamed&reserved=${encodeURIComponent(to)}`,
        303,
      );
    },
  );

  app.post(
    "/admin/settings/reserved-handles/delete/",
    requireAdminSession,
    requireSuperAdmin,
    requireAdminCsrf,
    async (c) => {
      const body = await c.req.parseBody();
      const handle = String(body.handle ?? "").trim();
      const revision = String(body.revision ?? "");
      if (!(await getAppRepos(c).reservedHandles.remove(handle, revision))) {
        return c.redirect("/admin/settings/?notice=reserved_handle_conflict", 303);
      }
      return c.redirect("/admin/settings/?notice=reserved_handle_removed", 303);
    },
  );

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
    const repos = getAppRepos(c);
    let status: "available" | "taken" | "reserved" | "invalid";
    if (handleRuleError(handle)) {
      status = "invalid";
    } else if (await repos.reservedHandles.isReserved(handle)) {
      status = "reserved";
    } else {
      const existing = await repos.sites.findByHandle(handle);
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
    const handleInput = body.handle === undefined ? body.slug : body.handle;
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
      if (handleInput !== undefined && typeof handleInput !== "string") {
        throw new Error("Handle must be a string.");
      }
      const site = await siteRepo.create(
        user.id,
        {
          name: nameInput,
          siteUrl: siteUrlInput || undefined,
          slug: handleInput,
          mediaBaseUrl: rawMediaBase,
          deployWebhookUrl: rawDeployHook,
          isDefault,
        },
        config.serverBaseUrl,
      );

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
            handle: typeof handleInput === "string" ? handleInput : "",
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

  app.post("/admin/sites/:handle/", requireAdminSession, requireAdminCsrf, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const target = await siteRepo.findByHandle(c.req.param("handle"));
    if (!target || target.userId !== user.id) {
      return adminMutationError(c, {
        status: 404,
        isJsonBody: (c.req.header("Content-Type") ?? "").includes("application/json"),
        error: "not_found",
        heading: "Site not found",
        backHref: "/admin/sites",
        backLabel: "Back to sites",
      });
    }
    const siteId = target.id;
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);
    if (await isStaleSiteForm(c, target, body)) {
      return adminMutationError(c, {
        status: 404,
        isJsonBody,
        error: "not_found",
        heading: "Site not found",
        backHref: "/admin/sites",
        backLabel: "Back to sites",
      });
    }

    const hasMediaBaseUrl = body.media_base_url !== undefined || body.mediaBaseUrl !== undefined;
    const rawMediaBaseUrl =
      body.media_base_url !== undefined ? body.media_base_url : body.mediaBaseUrl;
    const hasDeployWebhookUrl =
      body.deploy_webhook_url !== undefined || body.deployWebhookUrl !== undefined;
    const rawDeployWebhookUrl =
      body.deploy_webhook_url !== undefined ? body.deploy_webhook_url : body.deployWebhookUrl;
    const handleInput = body.handle === undefined ? body.slug : body.handle;
    const rawSiteUrl = body.site_url ?? body.siteUrl;
    const siteUrlInput = rawSiteUrl === undefined ? undefined : String(rawSiteUrl).trim();
    const mapsConfigured = Boolean(c.env.MAPS_CO_GEOCODE_KEY?.trim());
    const locationLookup =
      body.location_lookup_present === "true" ? body.location_lookup === "true" : undefined;
    const editValues: SiteFormValues = {
      locationLookup,
      name: String(body.name ?? target.name),
      handle: String(handleInput ?? target.slug),
      siteUrl: siteUrlInput ?? target.siteUrl,
      mediaBaseUrl: hasMediaBaseUrl ? String(rawMediaBaseUrl ?? "") : (target.mediaBaseUrl ?? ""),
      deployWebhookUrl: hasDeployWebhookUrl
        ? String(rawDeployWebhookUrl ?? "")
        : (target.deployWebhookUrl ?? ""),
      isDefault: target.isDefault || body.is_default === "true",
    };
    try {
      if (handleInput !== undefined && typeof handleInput !== "string") {
        throw new Error("Handle must be a string.");
      }
      const editRevision = body.site_edit_revision;
      const requiresEditRevision =
        locationLookup !== undefined ||
        editRevision !== undefined ||
        (!isJsonBody && handleInput !== undefined && handleInput.trim() !== target.slug);
      if (requiresEditRevision && editRevision !== String(target.editRevision)) {
        throw new SiteEditConflictError();
      }
      if (locationLookup && !target.locationLookup && !mapsConfigured) {
        throw new Error("Configure the Maps.co API key on the Worker before enabling lookups.");
      }
      const updated = await siteRepo.update(
        siteId,
        user.id,
        {
          name: body.name === undefined ? undefined : String(body.name),
          locationLookup,
          slug: handleInput,
          siteUrl: siteUrlInput,
          mediaBaseUrl: hasMediaBaseUrl
            ? rawMediaBaseUrl === null
              ? null
              : String(rawMediaBaseUrl)
            : undefined,
          deployWebhookUrl: hasDeployWebhookUrl
            ? rawDeployWebhookUrl === null
              ? null
              : String(rawDeployWebhookUrl)
            : undefined,
          isDefault:
            body.is_default === true || body.is_default === "true" || body.isDefault === true,
        },
        {
          serverBaseUrl: config.serverBaseUrl,
          expectedAuthRevision: target.authRevision,
          expectedSiteUrl: target.siteUrl,
          expectedEditRevision: requiresEditRevision ? target.editRevision : undefined,
        },
      );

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
      if (target.locationLookup && !updated.locationLookup) {
        await finishLocationOptOut(c.env.DB, siteId);
      }
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site: updated }, 200);
      }
      return c.redirect("/admin/sites?notice=site_updated", 303);
    } catch (error) {
      const conflict = error instanceof SiteEditConflictError;
      const message = error instanceof Error ? error.message : "Invalid site data";
      const status = conflict ? 409 : 400;
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json(
          { error: conflict ? "conflict" : "invalid_request", error_description: message },
          status,
        );
      }
      const csrfToken = await createAdminCsrfToken(user.id, config);
      return c.html(
        renderAdminSiteEditPage({
          site: target,
          mapsConfigured,
          csrfToken,
          serverBaseUrl: config.serverBaseUrl,
          error: conflict
            ? "This site has changed. Reload site details before saving again."
            : message,
          values: editValues,
          bluesky: await connection(c.env.DB, target.id),
          threads: await threadsConnection(c.env, target.id),
          conflict,
          editRevision: conflict ? String(body.site_edit_revision ?? "") : undefined,
          showSettings: user.role === "super_admin",
        }),
        status,
      );
    }
  });

  app.post("/admin/sites/:handle/default/", requireAdminSession, requireAdminCsrf, async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const target = await siteRepo.findByHandle(c.req.param("handle"));
    const updated =
      target && target.userId === user.id && !(await isStaleSiteForm(c, target))
        ? await siteRepo.setDefault(target.id, user.id)
        : null;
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
    const target = await siteRepo.findByHandle(c.req.param("handle") ?? "");
    const deleted =
      target &&
      target.userId === user.id &&
      !(await isStaleSiteForm(c, target)) &&
      (await siteRepo.delete(target.id, user.id));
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

  app.post("/admin/sites/:handle/delete/", requireAdminSession, requireAdminCsrf, handleDeleteSite);
  app.delete("/admin/sites/:handle/", requireAdminSession, requireAdminCsrf, handleDeleteSite);

  /** Resolve the Site named by the URL handle, only when the signed-in user owns it. */
  const ownedSiteByHandle = async (c: Context<AppEnv>): Promise<SiteRecord | null> => {
    const user = c.get("sessionUser");
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle") ?? "");
    return site && site.userId === user.id ? site : null;
  };

  /**
   * A form rendered for one Site must not act on a different Site that later
   * reused its handle. Requests without a Site ID (plain API calls) are unaffected.
   */
  const isStaleSiteForm = async (
    c: Context<AppEnv>,
    target: SiteRecord,
    parsedBody?: Record<string, unknown>,
  ): Promise<boolean> => {
    let body = parsedBody;
    if (!body) {
      const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
      if (contentType.includes("application/json")) {
        body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      } else if (
        contentType.includes("application/x-www-form-urlencoded") ||
        contentType.includes("multipart/form-data")
      ) {
        body = (await c.req.parseBody()) as Record<string, unknown>;
      } else {
        body = {};
      }
    }
    const submitted = body?.site_id === undefined ? body?.siteId : body.site_id;
    return submitted !== undefined && String(submitted) !== target.id;
  };

  /** Redirect a bare admin path to its canonical trailing-slash form, keeping the query. */
  const slashRedirect = async (c: Context<AppEnv>) => {
    if (!(await ownedSiteByHandle(c))) return viewerNotFound(c, "Site", "/admin/sites");
    const url = new URL(c.req.url);
    return c.redirect(`${url.pathname}/${url.search}`, 301);
  };
  for (const path of ["", "/edit", "/posts", "/media", "/tokens", "/posts/:type/:slug"]) {
    app.get(`/admin/sites/:handle${path}`, requireAdminSession, slashRedirect);
  }

  app.post("/admin/sites/:handle/threads/", requireAdminSession, requireAdminCsrf, async (c) => {
    const site = await ownedSiteByHandle(c);
    const body = await c.req.parseBody();
    const client = threadsApp(c.env);
    const session = getCookie(c, SESSION_COOKIE_NAME);
    if (!client || !site || body.site_id !== site.id || !session) return c.notFound();
    const stories = body.instagram_stories === "1";
    if (body.action === "connect")
      return c.redirect(await authorizeThreads(c.env, client, site.id, session, stories), 303);
    if (body.action === "save") {
      const revision = Number(body.revision);
      if (!Number.isSafeInteger(revision) || revision < 1) return c.text("Invalid revision", 400);
      const notice = await setThreadsEnabled(
        c.env,
        site.id,
        revision,
        body.enabled === "1",
        stories,
      ).catch(() => "failed");
      return c.redirect(`${siteViewerPath(site.slug)}edit/?threads=${notice}#threads`, 303);
    }
    if (body.action !== "verify") return c.text("Invalid action", 400);
    const verified = await verifyThreads(c.env, site.id, Number(body.revision)).catch(() => false);
    return c.redirect(
      `${siteViewerPath(site.slug)}edit/?threads=${verified ? "verified" : "failed"}#threads`,
      303,
    );
  });

  app.get(callbackPath, requireAdminSession, async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const client = threadsApp(c.env);
    const session = getCookie(c, SESSION_COOKIE_NAME);
    const state = c.req.query("state");
    if (!client || !session || !state) return c.text("Invalid Threads authorization.", 400);
    const pending = await consumeAuthorization(c.env.DB, session, state);
    if (!pending)
      return c.text(
        "Threads authorization expired or already used. Reconnect from Edit Site.",
        400,
      );
    const site = await getAppRepos(c).sites.findById(pending.site_id);
    if (!site || site.userId !== c.get("sessionUser").id) return c.notFound();
    const code = c.req.query("code");
    let notice = "failed-consent";
    if (code && !c.req.query("error")) {
      try {
        const saved = await connectThreads(c.env, client, site.id, pending.revision, code);
        notice = saved ? "verified" : "failed-conflict";
      } catch (error) {
        notice = error instanceof ThreadsRequestError ? error.message : "failed-save";
      }
    }
    return c.redirect(`${siteViewerPath(site.slug)}edit/?threads=${notice}#threads`, 303);
  });

  app.post(
    "/admin/sites/:handle/syndication/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const site = await ownedSiteByHandle(c);
      const body = await c.req.parseBody();
      if (!site || body.site_id !== site.id) return viewerNotFound(c, "Site", "/admin/sites");
      const verifying = body.action === "verify";
      const error = verifying
        ? await verifyConnection(c.env, site.id, body)
        : await saveConnection(c.env, site.id, body);
      if (!error && !verifying) {
        const notice = String(body.app_password ?? "").trim() ? "verified" : "saved";
        return c.redirect(
          `${siteViewerPath(site.slug)}edit/?syndication=${notice}#syndication`,
          303,
        );
      }
      const config = getAppConfig(c);
      const user = c.get("sessionUser");
      return c.html(
        renderAdminSiteEditPage({
          site,
          mapsConfigured: Boolean(c.env.MAPS_CO_GEOCODE_KEY?.trim()),
          csrfToken: await createAdminCsrfToken(user.id, config),
          serverBaseUrl: config.serverBaseUrl,
          showSettings: user.role === "super_admin",
          bluesky: await connection(c.env.DB, site.id),
          threads: await threadsConnection(c.env, site.id),
          syndicationError: error ?? undefined,
          syndicationNotice: !error ? "verified" : undefined,
        }),
        error ? 400 : 200,
      );
    },
  );

  app.get("/admin/sites/:handle/edit/", requireAdminSession, async (c) => {
    const site = await ownedSiteByHandle(c);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminSiteEditPage({
        site,
        mapsConfigured: Boolean(c.env.MAPS_CO_GEOCODE_KEY?.trim()),
        bluesky: await connection(c.env.DB, site.id),
        threads: await threadsConnection(c.env, site.id),
        threadsNotice: c.req.query("threads"),
        syndicationNotice: c.req.query("syndication"),
        csrfToken,
        serverBaseUrl: config.serverBaseUrl,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/sites/:handle/", requireAdminSession, async (c) => {
    const site = await ownedSiteByHandle(c);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");
    if (prefersJson(c)) return c.json({ site });
    const user = c.get("sessionUser");
    const csrfToken = await createAdminCsrfToken(user.id, getAppConfig(c));
    return c.html(
      renderAdminSitePage({ site, csrfToken, showSettings: user.role === "super_admin" }),
    );
  });

  app.get("/admin/sites/:handle/posts/", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { posts: postRepo } = getAppRepos(c);
    const site = await ownedSiteByHandle(c);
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
      return c.redirect(`${siteViewerPath(site.slug, "posts")}?page=${paging.totalPages}`, 302);
    }

    if (prefersJson(c)) {
      return c.json({ site, posts: items, paging });
    }
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminPostsPage({
        site,
        posts: items,
        summaries: await deliverySummaries(
          c.env.DB,
          items.map((post) => post.id),
        ),
        paging,
        csrfToken,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.post(
    "/admin/sites/:handle/posts/:type/:slug/retry/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const site = await ownedSiteByHandle(c);
      const body = await c.req.parseBody();
      if (!site || body.site_id !== site.id) return viewerNotFound(c, "Site", "/admin/sites");
      const path = siteViewerPath(site.slug, "posts");
      const post = await getAppRepos(c).posts.findBySlug(
        site.id,
        c.req.param("type") as PostType,
        c.req.param("slug"),
      );
      if (!post || post.id !== body.post_id) return viewerNotFound(c, "Post", path);
      const attempt = Number(body.attempt);
      const destination = body.destination;
      if (
        !Number.isSafeInteger(attempt) ||
        typeof destination !== "string" ||
        !(await (destination === "publication"
          ? startWait(c.env, post, attempt)
          : retryDelivery(c.env, post, destination, attempt)))
      )
        return c.text(
          "Cannot retry. Check the post status and sharing settings in Edit Site.",
          409,
        );
      return c.redirect(`${path}${post.type}/${encodeURIComponent(post.slug)}/`, 303);
    },
  );

  app.get("/admin/sites/:handle/posts/:type/:slug/", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { posts: postRepo } = getAppRepos(c);
    const site = await ownedSiteByHandle(c);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");

    const type = c.req.param("type") as PostType;
    const slug = c.req.param("slug");
    const postsPath = siteViewerPath(site.slug, "posts");
    if (!Object.hasOwn(TYPE_PATH_PREFIXES, type)) {
      return viewerNotFound(c, "Post", postsPath);
    }
    const post = await postRepo.findBySlug(site.id, type, slug);
    if (!post) {
      return viewerNotFound(c, "Post", postsPath);
    }

    if (prefersJson(c)) {
      return c.json({ site, post });
    }
    const csrfToken = await createAdminCsrfToken(user.id, config);
    return c.html(
      renderAdminPostDetailPage({
        site,
        post,
        publication: await publication(c.env.DB, post.id),
        deliveries: await deliveries(c.env.DB, post.id),
        csrfToken,
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.get("/admin/sites/:handle/media/", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { media: mediaRepo } = getAppRepos(c);
    const site = await ownedSiteByHandle(c);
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
      width: asset.width,
      height: asset.height,
      variants: buildPublicMediaVariants(site, config.mediaBaseUrl, asset.variants),
      exif: asset.exif,
      location: asset.location,
    }));
    const paging = {
      page,
      totalPages: Math.max(1, Math.ceil(total / VIEWER_MEDIA_PER_PAGE)),
      total,
    };
    if (page > paging.totalPages && !prefersJson(c)) {
      return c.redirect(`${siteViewerPath(site.slug, "media")}?page=${paging.totalPages}`, 302);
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
        locationBackfill:
          site.locationLookup && c.env.MAPS_CO_GEOCODE_KEY?.trim()
            ? {
                after: locationCursor(c.req.query("after")),
                partial: c.req.query("partial") === "1",
              }
            : undefined,
        csrfToken,
        notice: resolveNotice(c.req.query("notice")),
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.post(
    "/admin/sites/:handle/media/backfill-locations/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const site = await ownedSiteByHandle(c);
      if (!site) return viewerNotFound(c, "Site", "/admin/sites");
      const body = (c.req.header("Content-Type") ?? "").toLowerCase().includes("application/json")
        ? await c.req.json<Record<string, unknown>>()
        : await c.req.parseBody();
      const mediaPath = siteViewerPath(site.slug, "media");
      const key = c.env.MAPS_CO_GEOCODE_KEY?.trim();
      if (body?.site_id !== site.id || !site.locationLookup || !key) {
        return adminMutationError(c, {
          status: 409,
          error: "conflict",
          heading: "Location backfill unavailable",
          message: "Reload Media and check that Maps.co lookups are enabled for this site.",
          backHref: mediaPath,
          backLabel: "Back to Media",
        });
      }

      const summary = await backfillLocations({
        db: c.env.DB,
        siteId: site.id,
        key,
        mediaStore: getMediaStore(c),
        originalsStore: getOriginalsStore(c),
        after: locationCursor(body.after),
      });
      const partial = body.partial === "1" || summary.failed > 0;
      const notice = summary.status === "complete" && partial ? "partial" : summary.status;
      const search = new URLSearchParams({ notice: `locations_${notice}` });
      if (notice === "more" || notice === "throttled") {
        search.set("after", String(summary.next));
        if (partial) search.set("partial", "1");
      }
      if (wantsJsonResponse(c)) return c.json({ ...summary, partial, search: search.toString() });
      return c.redirect(`${mediaPath}?${search}`, 303);
    },
  );

  app.post(
    "/admin/sites/:handle/media/backfill/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const site = await ownedSiteByHandle(c);
      if (!site) return viewerNotFound(c, "Site", "/admin/sites");
      const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
      if (await isStaleSiteForm(c, site)) {
        return adminMutationError(c, {
          status: 409,
          isJsonBody,
          error: "conflict",
          message: "Reload the Media page and try again.",
          heading: "Site changed",
          backHref: "/admin/sites",
          backLabel: "Back to sites",
        });
      }

      const summary = await backfillSiteMediaAssets({
        site,
        mediaRepo: getAppRepos(c).media,
        mediaStore: getMediaStore(c),
        originalsStore: getOriginalsStore(c),
        imageProcessor: getImageProcessor(c),
      });

      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ ok: true, ...summary });
      }

      const noticeKey =
        summary.failed > 0
          ? "media_backfill_partial"
          : summary.processed > 0
            ? "media_backfilled"
            : "media_backfill_noop";
      return c.redirect(`${siteViewerPath(site.slug, "media")}?notice=${noticeKey}`, 302);
    },
  );

  const siteTokensPath = (handle: string) => siteViewerPath(handle, "tokens");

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
          serverBaseUrl: config.serverBaseUrl,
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
        siteAuthRevision: site.authRevision,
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
          backHref: siteTokensPath(site.slug),
          serverBaseUrl: config.serverBaseUrl,
          siteUrl: site.siteUrl,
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
      body,
    };
  };

  app.get("/admin/sites/:handle/tokens/", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { tokens: tokenRepo } = getAppRepos(c);
    const site = await ownedSiteByHandle(c);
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
        serverBaseUrl: config.serverBaseUrl,
        statusFilter: parseTokenStatusFilter(c.req.query("status")),
        notice: resolveNotice(c.req.query("notice")),
        showSettings: user.role === "super_admin",
      }),
    );
  });

  app.post("/admin/sites/:handle/tokens/", requireAdminSession, requireAdminCsrf, async (c) => {
    const site = await ownedSiteByHandle(c);
    if (!site) return viewerNotFound(c, "Site", "/admin/sites");
    const { isJsonBody, name, scopes, body } = await readMintBody(c);
    if (await isStaleSiteForm(c, site, body)) return viewerNotFound(c, "Site", "/admin/sites");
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
    return c.redirect(`${siteTokensPath(target.slug)}${search ? `?${search}` : ""}`, 302);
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
  const tokenReturnPath = async (
    c: Context<AppEnv>,
    token: AccessTokenRecord | null,
    notice: string,
  ) => {
    if (!token?.siteId) return `/admin/sites?notice=${notice}`;
    const site = await getAppRepos(c)
      .sites.findByIdForUser(token.siteId, token.userId)
      .catch(() => null);
    return site ? `${siteTokensPath(site.slug)}?notice=${notice}` : `/admin/sites?notice=${notice}`;
  };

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
    return c.redirect(await tokenReturnPath(c, token, "token_revoked"), 303);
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
    return c.redirect(await tokenReturnPath(c, token, "token_deleted"), 303);
  };

  app.post("/admin/tokens/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteToken);
  app.delete("/admin/tokens/:id", requireAdminSession, requireAdminCsrf, handleDeleteToken);

  return app;
}
