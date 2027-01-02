import { Hono, type Context } from "hono";
import type { GitHubOAuthClient } from "../auth/github";
import { connectionName, CONNECTION_NAME_ERROR } from "../auth/connection-name";
import {
  lastListPage,
  rememberList,
  setNotice,
  takeNotice,
  takeReturnTo,
} from "../auth/browser-state";
import {
  adminCsrfForbiddenResponse,
  clearSessionCookie,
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
import { scheduleDeployHook } from "../deploy/schedule-hook";
import * as ferryman from "../ferryman/account";
import { results, retryFailure } from "../ferryman/results";
import { renderFerrymanPage } from "../ui/ferryman";
import { finishLocationOptOut } from "../media/location";
import type { MediaAssetRecord } from "../media/media-repo";
import { backfillLocations } from "../media/location-backfill";
import {
  backfillSiteMediaAssets,
  buildMediaUrl,
  buildPublicMediaVariants,
} from "../media/media-service";
import { normalizeRights } from "../media/rights";
import { postVideoStates, retryConversion } from "../media/video";
import { TYPE_PATH_PREFIXES } from "../posts/slug";
import { missingProperty, type PostType } from "../posts/types";
import { handleRuleError } from "../sites/handle";
import { grantedSites } from "../sites/resolve-site";
import { SiteEditConflictError, type SiteRecord } from "../sites/site-repo";
import {
  renderConnectedAppsPage,
  renderAdminMediaDeletePage,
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
  type NoticeKey,
  type SiteFormValues,
  type TokenStatusFilter,
} from "../ui";
import {
  pagePath,
  postDetailPath,
  postListOf,
  postListPath,
  siteViewerPath,
  type MediaRightsForm,
  type PostList,
} from "../ui/viewer-pages";
import { publication, startWait } from "../publication/publication";
import { adminError, adminPageProps, siteGuard, siteNotFound } from "./admin-request";
import { deleteMedia, deletePost, mediaUsage, restorePost, type MediaUsage } from "./post-actions";

export interface AdminRouteDeps {
  githubClient: GitHubOAuthClient;
}

/** Redirect to an admin page that shows a banner once. */
function redirectWithNotice(
  c: Context<AppEnv>,
  path: string,
  notice: NoticeKey,
  details?: Record<string, string>,
) {
  setNotice(c, notice, details);
  return c.redirect(path, 303);
}

const VIEWER_POSTS_PER_PAGE = 25;
const VIEWER_MEDIA_PER_PAGE = 48;

/** Photos to process per request. Each one reads its original and can generate four images. */
const MEDIA_BACKFILL_BATCH = 3;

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

const postNotFound = (c: Context<AppEnv>, backHref: string) =>
  adminError(c, {
    status: 404,
    error: "not_found",
    heading: "Post not found",
    backHref,
    backLabel: "Back",
  });

export function createAdminRoutes(deps: AdminRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/admin", noStoreHeaders);
  app.use("/admin/*", noStoreHeaders);
  app.use("/login", noStoreHeaders);
  app.use("/auth/github", noStoreHeaders);
  app.use("/auth/github/*", noStoreHeaders);

  app.get("/login", async (c) => {
    const config = getAppConfig(c);
    const existingUser = await getSessionUser(c, config);
    if (existingUser) {
      return c.redirect(takeReturnTo(c), 302);
    }

    const notice = resolveNotice(takeNotice(c).get("notice"));
    return c.html(renderLoginPage({ authorizeHref: "/auth/github", notice }));
  });

  app.get("/auth/github", async (c) => {
    const config = getAppConfig(c);
    const returnTo = takeReturnTo(c);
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
    } catch {
      console.error("GitHub OAuth exchange failed");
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
    setNotice(c, "logged_out");
    return c.redirect("/login", 302);
  });

  app.post("/admin/logout-all", requireAdminSession, requireAdminCsrf, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    await getAppRepos(c).sessions.revokeAllForUser(user.id);
    clearSessionCookie(c, config);
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    setNotice(c, "sessions_revoked");
    return c.redirect("/login", 302);
  });

  app.get("/admin", requireAdminSession, (c) => c.redirect("/admin/sites", 302));

  const ferrymanPath = "/admin/ferryman/";
  app.get(ferrymanPath, requireAdminSession, async (c) => {
    const account = await ferryman.settings(c.env.DB, c.get("sessionUser").id);
    return c.html(
      renderFerrymanPage({
        ...(await adminPageProps(c)),
        account,
        notice: resolveNotice(takeNotice(c).get("notice")),
      }),
    );
  });

  app.post("/admin/ferryman/connect/", requireAdminSession, requireAdminCsrf, async (c) => {
    const body = await c.req.parseBody();
    const key = typeof body.key === "string" ? body.key.trim() : "";
    const ok = await ferryman.connect(c.env, c.get("sessionUser").id, key).catch(() => null);
    if (ok === null) return redirectWithNotice(c, ferrymanPath, "ferryman_storage");
    return redirectWithNotice(c, ferrymanPath, ok ? "ferryman_saved" : "ferryman_failed");
  });

  app.post("/admin/ferryman/refresh/", requireAdminSession, requireAdminCsrf, async (c) => {
    const body = await c.req.parseBody();
    const ok = await ferryman
      .refresh(c.env, c.get("sessionUser").id, String(body.revision ?? ""))
      .catch(() => null);
    if (ok === null) return redirectWithNotice(c, ferrymanPath, "ferryman_storage");
    return redirectWithNotice(c, ferrymanPath, ok ? "ferryman_refreshed" : "ferryman_failed");
  });

  app.post("/admin/ferryman/dry-run/", requireAdminSession, requireAdminCsrf, async (c) => {
    const body = await c.req.parseBody();
    const dryRun = body.mode === "preview";
    const confirmed = dryRun || (body.mode === "live" && body.confirm === "publish");
    const ok =
      confirmed &&
      (await ferryman.changeDryRun(
        c.env.DB,
        c.get("sessionUser").id,
        String(body.revision ?? ""),
        dryRun,
      ));
    return redirectWithNotice(c, ferrymanPath, ok ? "ferryman_mode" : "ferryman_conflict");
  });

  app.get("/admin/settings/", requireAdminSession, requireSuperAdmin, async (c) => {
    const user = c.get("sessionUser");
    const repos = getAppRepos(c);
    const [{ csrfToken }, users, reservedHandles] = await Promise.all([
      adminPageProps(c),
      repos.users.listUsersWithStats(),
      repos.reservedHandles.list(),
    ]);
    const saved = takeNotice(c);
    let notice = resolveNotice(saved.get("notice"));
    const reserved = saved.get("reserved");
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
        return redirectWithNotice(c, "/admin/settings/", "reserved_handle_invalid");
      }
      if (!(await getAppRepos(c).reservedHandles.add(handle))) {
        return redirectWithNotice(c, "/admin/settings/", "reserved_handle_conflict");
      }
      return redirectWithNotice(c, "/admin/settings/", "reserved_handle_added", {
        reserved: handle,
      });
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
        return redirectWithNotice(c, "/admin/settings/", "reserved_handle_invalid");
      }
      const revision = String(body.revision ?? "");
      if (!(await getAppRepos(c).reservedHandles.rename(from, to, revision))) {
        return redirectWithNotice(c, "/admin/settings/", "reserved_handle_conflict");
      }
      return redirectWithNotice(c, "/admin/settings/", "reserved_handle_renamed", { reserved: to });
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
        return redirectWithNotice(c, "/admin/settings/", "reserved_handle_conflict");
      }
      return redirectWithNotice(c, "/admin/settings/", "reserved_handle_removed");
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

    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminSitesPage({
        sites,
        serverHost: new URL(config.serverBaseUrl).host,
        serverBaseUrl: config.serverBaseUrl,
        notice: resolveNotice(takeNotice(c).get("notice")),
        ...pageProps,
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

  // Registered after handle-availability, which is not about one Site.
  app.use("/admin/sites/:handle/*", ...siteGuard);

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
      return redirectWithNotice(c, "/admin/sites", "site_created");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid site data";
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ error: "invalid_request", error_description: message }, 400);
      }
      const [sites, pageProps] = await Promise.all([
        siteRepo.listByUser(user.id),
        adminPageProps(c),
      ]);
      return c.html(
        renderAdminSitesPage({
          sites,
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
          ...pageProps,
        }),
        400,
      );
    }
  });

  app.post("/admin/sites/:handle/", async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const target = c.get("site");
    const siteId = target.id;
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
    const handleInput = body.handle === undefined ? body.slug : body.handle;
    const rawSiteUrl = body.site_url ?? body.siteUrl;
    const siteUrlInput = rawSiteUrl === undefined ? undefined : String(rawSiteUrl).trim();
    const mapsConfigured = Boolean(c.env.MAPS_CO_GEOCODE_KEY?.trim());
    const locationLookup =
      body.location_lookup_present === "true" ? body.location_lookup === "true" : undefined;
    const crossposting =
      body.crossposting_present === "true" ? body.crossposting === "true" : undefined;
    const editValues: SiteFormValues = {
      crossposting,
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
        crossposting !== undefined ||
        locationLookup !== undefined ||
        editRevision !== undefined ||
        (!isJsonBody && handleInput !== undefined && handleInput.trim() !== target.slug);
      if (requiresEditRevision && editRevision !== String(target.editRevision)) {
        throw new SiteEditConflictError();
      }
      if (locationLookup && !target.locationLookup && !mapsConfigured) {
        throw new Error("Configure the Maps.co API key on the Worker before enabling lookups.");
      }
      if (crossposting && !target.crossposting && !(await ferryman.settings(c.env.DB, user.id))) {
        throw new Error("Connect Ferryman under Account before turning on crossposting.");
      }
      const updated = await siteRepo.update(
        siteId,
        user.id,
        {
          name: body.name === undefined ? undefined : String(body.name),
          locationLookup,
          crossposting,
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

      if (!updated) return siteNotFound(c);
      if (target.locationLookup && !updated.locationLookup) {
        await finishLocationOptOut(c.env.DB, siteId);
      }
      if (wantsJsonResponse(c, isJsonBody)) {
        return c.json({ site: updated }, 200);
      }
      return redirectWithNotice(c, "/admin/sites", "site_updated");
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
      const pageProps = await adminPageProps(c);
      return c.html(
        renderAdminSiteEditPage({
          site: target,
          mapsConfigured,
          serverBaseUrl: config.serverBaseUrl,
          error: conflict
            ? "This site has changed. Reload site details before saving again."
            : message,
          values: editValues,
          conflict,
          editRevision: conflict ? String(body.site_edit_revision ?? "") : undefined,
          ...pageProps,
        }),
        status,
      );
    }
  });

  app.post("/admin/sites/:handle/default/", async (c) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    const updated = await siteRepo.setDefault(c.get("site").id, user.id);
    if (!updated) return siteNotFound(c);
    if (prefersJson(c)) {
      return c.json({ site: updated }, 200);
    }
    return redirectWithNotice(c, "/admin/sites", "site_default_updated");
  });

  const handleDeleteSite = async (c: Context<AppEnv>) => {
    const user = c.get("sessionUser");
    const siteRepo = getAppRepos(c).sites;
    if (!(await siteRepo.delete(c.get("site").id, user.id))) return siteNotFound(c);
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return redirectWithNotice(c, "/admin/sites", "site_deleted");
  };

  app.post("/admin/sites/:handle/delete/", handleDeleteSite);
  app.delete("/admin/sites/:handle/", handleDeleteSite);

  /** Redirect a bare admin path to its canonical trailing-slash form, keeping the query. */
  const slashRedirect = (c: Context<AppEnv>) => {
    const url = new URL(c.req.url);
    return c.redirect(`${url.pathname}/${url.search}`, 301);
  };
  for (const path of [
    "",
    "/edit",
    "/posts",
    "/media",
    "/tokens",
    "/posts/:list{private|drafts|deleted|published}",
    "/posts/:type/:slug",
    "/posts/:list{private|drafts|deleted}/page/:page",
    "/media/page/:page",
    "/tokens/:status{active|revoked}",
    "/media/:id/delete",
  ]) {
    app.get(`/admin/sites/:handle${path}`, slashRedirect);
  }

  app.get("/admin/sites/:handle/edit/", async (c) => {
    const site = c.get("site");
    const config = getAppConfig(c);
    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminSiteEditPage({
        site,
        mapsConfigured: Boolean(c.env.MAPS_CO_GEOCODE_KEY?.trim()),
        serverBaseUrl: config.serverBaseUrl,
        ...pageProps,
      }),
    );
  });

  app.get("/admin/sites/:handle/", async (c) => {
    const site = c.get("site");
    if (prefersJson(c)) return c.json({ site });
    return c.redirect(siteViewerPath(site.slug, "posts"), 302);
  });

  async function postsPage(c: Context<AppEnv>, list: PostList) {
    const { posts: postRepo } = getAppRepos(c);
    const site = c.get("site");

    const listPath = postListPath(site.slug, list);
    const page = parsePageNumber(c.req.param("page"));
    if (c.req.param("page") && page === 1) return c.redirect(listPath, 302);
    const { items, total } = await postRepo.list(site.id, {
      limit: VIEWER_POSTS_PER_PAGE,
      offset: (page - 1) * VIEWER_POSTS_PER_PAGE,
      includeDrafts: true,
      onlyDeleted: list === "deleted",
      statusOnly: list === "deleted" ? undefined : list === "drafts" ? "draft" : "published",
      visibility:
        list === "private"
          ? ["private"]
          : list === "published"
            ? ["public", "unlisted"]
            : undefined,
    });
    const paging = {
      page,
      totalPages: Math.max(1, Math.ceil(total / VIEWER_POSTS_PER_PAGE)),
      total,
    };
    if (page > paging.totalPages && !prefersJson(c)) {
      return c.redirect(pagePath(listPath, paging.totalPages), 302);
    }

    if (prefersJson(c)) {
      return c.json({ site, posts: items, paging });
    }
    rememberList(c, pagePath(listPath, page));
    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminPostsPage({
        sharing: await results(
          c.env.DB,
          items.map((item) => item.id),
        ),
        site,
        posts: items,
        list,
        paging,
        ...pageProps,
      }),
    );
  }

  for (const [path, list] of [
    ["", "published"],
    ["private/", "private"],
    ["drafts/", "drafts"],
    ["deleted/", "deleted"],
  ] as const) {
    app.get(`/admin/sites/:handle/posts/${path}`, (c) => postsPage(c, list));
    app.get(`/admin/sites/:handle/posts/${path}page/:page/`, (c) => postsPage(c, list));
  }
  app.get("/admin/sites/:handle/posts/published/", (c) =>
    c.redirect(postListPath(c.get("site").slug, "published"), 301),
  );

  /** The Post a Post Details form was submitted for. */
  async function submittedPost(c: Context<AppEnv>) {
    const site = c.get("site");
    const body = await c.req.parseBody();
    const post = await getAppRepos(c).posts.findBySlug(
      site.id,
      c.req.param("type") as PostType,
      c.req.param("slug") ?? "",
    );
    if (!post || post.id !== body.post_id) return null;
    return { post, body };
  }

  app.post("/admin/sites/:handle/posts/:type/:slug/delete/", async (c) => {
    const site = c.get("site");
    const submitted = await submittedPost(c);
    if (!submitted) return postNotFound(c, siteViewerPath(site.slug, "posts"));
    if (!submitted.post.deletedAt) await deletePost(c, site, submitted.post);
    return redirectWithNotice(c, postDetailPath(site.slug, submitted.post), "post_deleted");
  });

  app.post("/admin/sites/:handle/posts/:type/:slug/restore/", async (c) => {
    const site = c.get("site");
    const submitted = await submittedPost(c);
    if (!submitted) return postNotFound(c, siteViewerPath(site.slug, "posts"));
    const { post } = submitted;
    if (post.deletedAt) await restorePost(c, site, post);
    const notice = missingProperty(post) ? "post_restored_draft" : "post_restored";
    return redirectWithNotice(c, postDetailPath(site.slug, post), notice);
  });

  app.post("/admin/sites/:handle/posts/:type/:slug/retry-sharing/", async (c) => {
    const submitted = await submittedPost(c);
    if (!submitted) return postNotFound(c, siteViewerPath(c.get("site").slug, "posts"));
    const { post, body } = submitted;
    if (!(await retryFailure(c.env, post, String(body.retry_id ?? ""))))
      return c.text("Cannot retry. Check the public page and reload the post.", 409);
    return c.redirect(postDetailPath(c.get("site").slug, post), 303);
  });

  app.post("/admin/sites/:handle/posts/:type/:slug/retry/", async (c) => {
    const submitted = await submittedPost(c);
    if (!submitted) return postNotFound(c, siteViewerPath(c.get("site").slug, "posts"));
    const { post, body } = submitted;
    const attempt = Number(body.attempt);
    if (!Number.isSafeInteger(attempt) || !(await startWait(c.env, post, attempt)))
      return c.text("Cannot retry. Reload the post and check its status.", 409);
    return c.redirect(postDetailPath(c.get("site").slug, post), 303);
  });

  app.get("/admin/sites/:handle/posts/:type/:slug/", async (c) => {
    const { posts: postRepo } = getAppRepos(c);
    const site = c.get("site");

    const type = c.req.param("type") as PostType;
    const slug = c.req.param("slug");
    const postsPath = siteViewerPath(site.slug, "posts");
    if (!Object.hasOwn(TYPE_PATH_PREFIXES, type)) {
      return postNotFound(c, postsPath);
    }
    const post = await postRepo.findBySlug(site.id, type, slug);
    if (!post) {
      return postNotFound(c, postsPath);
    }

    if (prefersJson(c)) {
      return c.json({ site, post });
    }
    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminPostDetailPage({
        sharing: (await results(c.env.DB, [post.id])).get(post.id),
        site,
        post,
        publication: await publication(c.env.DB, post.id),
        videoStates: post.videos.length > 0 ? await postVideoStates(c.env.DB, post.id) : [],
        listHref: lastListPage(c, postListPath(site.slug, postListOf(post))),
        notice: resolveNotice(takeNotice(c).get("notice")),
        ...pageProps,
      }),
    );
  });

  /** The Media page, optionally reopening one image's rejected copyright form. */
  async function mediaPage(c: Context<AppEnv>, page: number, rightsForm?: MediaRightsForm) {
    const config = getAppConfig(c);
    const { media: mediaRepo } = getAppRepos(c);
    const site = c.get("site");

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
      rights: asset.rights,
      video: asset.video,
    }));
    const paging = {
      page,
      totalPages: Math.max(1, Math.ceil(total / VIEWER_MEDIA_PER_PAGE)),
      total,
    };
    const mediaPath = siteViewerPath(site.slug, "media");
    if (page > paging.totalPages && !prefersJson(c)) {
      return c.redirect(pagePath(mediaPath, paging.totalPages), 302);
    }

    if (prefersJson(c)) {
      return c.json({ site, assets, paging });
    }
    rememberList(c, pagePath(mediaPath, page));
    const saved = takeNotice(c);
    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminMediaPage({
        site,
        assets,
        paging,
        locationBackfill:
          site.locationLookup && c.env.MAPS_CO_GEOCODE_KEY?.trim()
            ? {
                after: locationCursor(saved.get("after")),
                partial: saved.get("partial") === "1",
              }
            : undefined,
        rightsForm,
        notice: rightsForm
          ? { tone: "error", text: "Copyright and license details were not saved." }
          : resolveNotice(saved.get("notice")),
        ...pageProps,
      }),
      rightsForm ? 400 : 200,
    );
  }

  app.get("/admin/sites/:handle/media/", (c) => mediaPage(c, 1));
  app.get("/admin/sites/:handle/media/page/:page/", (c) => {
    const page = parsePageNumber(c.req.param("page"));
    if (page === 1) return c.redirect(siteViewerPath(c.get("site").slug, "media"), 302);
    return mediaPage(c, page);
  });

  app.post("/admin/sites/:handle/media/:id/rights/", async (c) => {
    const site = c.get("site");
    const mediaPath = siteViewerPath(site.slug, "media");
    const body = await c.req.parseBody();
    const text = (name: string) => {
      const value = body[name];
      return typeof value === "string" ? value : null;
    };
    const creator = text("creator");
    const copyrightNotice = text("copyright_notice");
    const licenseUrl = text("license_url");
    const sourceUrl = text("source_url");
    // A blank field clears its value, so a request that leaves one out must not save.
    if (creator === null || copyrightNotice === null || licenseUrl === null || sourceUrl === null) {
      return adminError(c, {
        status: 400,
        error: "invalid_request",
        heading: "Details not saved",
        message: "Reload Media and try again.",
        backHref: mediaPath,
        backLabel: "Back to Media",
      });
    }
    const values = { creator, copyrightNotice, licenseUrl, sourceUrl };
    const page = parsePageNumber(text("page") ?? undefined);
    const assetId = c.req.param("id");
    const { rights, invalid } = normalizeRights(values);
    if (invalid.length > 0 && wantsJsonResponse(c)) {
      return c.json({ error: "invalid_request", invalid }, 400);
    }
    if (invalid.length > 0) return mediaPage(c, page, { assetId, values, invalid });

    const result = await getAppRepos(c).media.setRights(site.id, assetId, rights);
    if (result === "missing") {
      return adminError(c, {
        status: 404,
        error: "not_found",
        heading: "Image not found",
        backHref: mediaPath,
        backLabel: "Back to Media",
      });
    }
    if (result === "changed") scheduleDeployHook(c, site, "media.updated");
    return redirectWithNotice(c, pagePath(mediaPath, page), "media_rights_saved");
  });

  /** The page that confirms deleting a Media Asset, or lists the Posts that prevent it. */
  async function mediaDeletePage(c: Context<AppEnv>, asset: MediaAssetRecord, usage: MediaUsage) {
    const site = c.get("site");
    const { variants } = asset;
    const poster = variants["480"] ?? variants["960"];
    const previewKey = poster?.r2Key ?? (asset.video ? null : asset.r2Key);
    return renderAdminMediaDeletePage({
      site,
      asset: {
        id: asset.id,
        filename: asset.filename,
        isVideo: asset.video !== null,
        previewUrl: previewKey && buildMediaUrl(site, getAppConfig(c).mediaBaseUrl, previewKey),
      },
      usage,
      listHref: lastListPage(c, siteViewerPath(site.slug, "media")),
      ...(await adminPageProps(c)),
    });
  }

  /** The Site's Media Asset in the URL, or the error to answer with. */
  async function deletableAsset(c: Context<AppEnv>) {
    const site = c.get("site");
    const back = { backHref: siteViewerPath(site.slug, "media"), backLabel: "Back to Media" };
    const asset = await getAppRepos(c).media.findById(c.req.param("id") ?? "");
    if (!asset || asset.siteId !== site.id) {
      const heading = "Media not found";
      return adminError(c, { status: 404, error: "not_found", heading, ...back });
    }
    if (asset.video?.status === "processing") {
      // A running conversion would store its files again after they were erased.
      return adminError(c, {
        status: 409,
        error: "conflict",
        heading: "Video still converting",
        message: "Wait for the conversion to finish, then delete the video.",
        ...back,
      });
    }
    return asset;
  }

  app.get("/admin/sites/:handle/media/:id/delete/", async (c) => {
    const asset = await deletableAsset(c);
    if (asset instanceof Response) return asset;
    const usage = await mediaUsage(c, c.get("site"), asset);
    return c.html(await mediaDeletePage(c, asset, usage));
  });

  app.post("/admin/sites/:handle/media/:id/delete/", async (c) => {
    const site = c.get("site");
    const asset = await deletableAsset(c);
    if (asset instanceof Response) return asset;
    const usage = await mediaUsage(c, site, asset);
    if (usage.inText.length > 0) return c.html(await mediaDeletePage(c, asset, usage), 409);
    const erased = await deleteMedia(c, site, asset, usage);
    const notice = erased ? "media_deleted" : "media_delete_failed";
    return redirectWithNotice(c, lastListPage(c, siteViewerPath(site.slug, "media")), notice);
  });

  app.post("/admin/sites/:handle/media/:id/convert/", async (c) => {
    const site = c.get("site");
    const mediaPath = siteViewerPath(site.slug, "media");
    const body = await c.req.parseBody();
    const attempt = Number(body.attempt);
    if (
      !Number.isSafeInteger(attempt) ||
      !(await retryConversion(c.env, site.id, c.req.param("id"), attempt))
    ) {
      return adminError(c, {
        status: 409,
        error: "conflict",
        heading: "Conversion not started",
        message: "Reload Media to see this video's current status.",
        backHref: mediaPath,
        backLabel: "Back to Media",
      });
    }
    const page = parsePageNumber(typeof body.page === "string" ? body.page : undefined);
    return redirectWithNotice(c, pagePath(mediaPath, page), "video_retried");
  });

  app.post("/admin/sites/:handle/media/backfill-locations/", async (c) => {
    const site = c.get("site");
    const body = (c.req.header("Content-Type") ?? "").toLowerCase().includes("application/json")
      ? await c.req.json<Record<string, unknown>>()
      : await c.req.parseBody();
    const mediaPath = siteViewerPath(site.slug, "media");
    const key = c.env.MAPS_CO_GEOCODE_KEY?.trim();
    if (!site.locationLookup || !key) {
      return adminError(c, {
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
      after: locationCursor(body?.after),
    });
    const partial = body?.partial === "1" || summary.failed > 0;
    const notice = summary.status === "complete" && partial ? "partial" : summary.status;
    // The Media page asks for the next batch itself, so only the last one needs a banner.
    if (!wantsJsonResponse(c) || notice !== "more") {
      setNotice(c, `locations_${notice}` as const, {
        ...((notice === "more" || notice === "throttled") && {
          after: String(summary.next),
          partial: partial ? "1" : "0",
        }),
      });
    }
    if (wantsJsonResponse(c)) return c.json({ ...summary, partial });
    return c.redirect(mediaPath, 303);
  });

  app.post("/admin/sites/:handle/media/backfill/", async (c) => {
    const site = c.get("site");
    const isJsonBody = (c.req.header("Content-Type") ?? "").includes("application/json");
    const body = isJsonBody ? {} : await c.req.parseBody();
    const summary = await backfillSiteMediaAssets({
      site,
      mediaRepo: getAppRepos(c).media,
      mediaStore: getMediaStore(c),
      originalsStore: getOriginalsStore(c),
      imageProcessor: getImageProcessor(c),
      // The Media page asks for small batches so it can show progress.
      ...(body.batch === "1" && {
        after: typeof body.after === "string" ? body.after : undefined,
        limit: MEDIA_BACKFILL_BATCH,
      }),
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
    return redirectWithNotice(c, siteViewerPath(site.slug, "media"), noticeKey);
  });

  const siteTokensPath = (handle: string) => siteViewerPath(handle, "tokens");

  app.get("/admin/connected-apps", slashRedirect);
  app.get("/admin/connected-apps/", requireAdminSession, async (c) => {
    const { id } = c.get("sessionUser");
    const { tokens, sites } = getAppRepos(c);
    const [apps, owned] = await Promise.all([
      tokens.listByUser(id, "connected"),
      sites.listByUser(id),
    ]);
    const connections = apps.map((token) => ({
      id: token.id,
      clientId: token.clientId!,
      connectionName: token.connectionName ?? null,
      approvedAt: token.approvedAt,
      createdAt: token.createdAt,
      lastUsedAt: token.lastUsedAt,
      scopes: token.scopes,
      allSites: token.grant?.mode === "all",
      sites: grantedSites(owned, token).map(({ name, slug }) => ({ name, handle: slug })),
    }));
    if (prefersJson(c)) return c.json({ connections });
    return c.html(
      renderConnectedAppsPage({
        connections,
        notice: resolveNotice(takeNotice(c).get("notice")),
        ...(await adminPageProps(c)),
      }),
    );
  });

  const connectionNotFound = (c: Context<AppEnv>) =>
    adminError(c, {
      status: 404,
      error: "not_found",
      heading: "Connection not found",
      backHref: "/admin/connected-apps/",
      backLabel: "Back to Connected Apps",
    });

  app.post(
    "/admin/connected-apps/:id/rename/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const body = c.req.header("Content-Type")?.includes("application/json")
        ? await c.req.json<{ connection_name?: unknown }>().catch(() => null)
        : await c.req.parseBody({ all: true });
      const label = connectionName.safeParse(body?.connection_name);
      if (!label.success) {
        return adminError(c, {
          status: 400,
          error: "invalid_request",
          heading: "Could not rename connection",
          message: CONNECTION_NAME_ERROR,
          backHref: "/admin/connected-apps/",
          backLabel: "Back to Connected Apps",
        });
      }
      const { tokens } = getAppRepos(c);
      if (
        !(await tokens.renameConnection(c.req.param("id"), c.get("sessionUser").id, label.data))
      ) {
        return connectionNotFound(c);
      }
      if (wantsJsonResponse(c)) return c.json({ connectionName: label.data });
      return redirectWithNotice(c, "/admin/connected-apps/", "connection_renamed");
    },
  );

  app.post(
    "/admin/connected-apps/:id/revoke/",
    requireAdminSession,
    requireAdminCsrf,
    async (c) => {
      const user = c.get("sessionUser");
      const { tokens } = getAppRepos(c);
      const token = await tokens.findByIdForUser(c.req.param("id"), user.id);
      if (!token?.clientId || !(await tokens.revoke(token.id, user.id))) {
        return connectionNotFound(c);
      }
      if (prefersJson(c)) return c.json({ revoked: true });
      return redirectWithNotice(c, "/admin/connected-apps/", "connection_revoked");
    },
  );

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
      const [tokens, pageProps] = await Promise.all([
        tokenRepo.listByUser(user.id, "manual"),
        adminPageProps(c),
      ]);
      return c.html(
        renderAdminTokensPage({
          site,
          tokens: tokens.filter((t) => t.siteId === site.id),
          serverBaseUrl: config.serverBaseUrl,
          mintError: message,
          mintValues: { name, scopes },
          ...pageProps,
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

      const pageProps = await adminPageProps(c);
      return c.html(
        renderMintedTokenPage({
          plaintext,
          record,
          site,
          serverBaseUrl: config.serverBaseUrl,
          ...pageProps,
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

  async function tokensPage(c: Context<AppEnv>, statusFilter: TokenStatusFilter) {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const { tokens: tokenRepo } = getAppRepos(c);
    const site = c.get("site");

    const tokens = (await tokenRepo.listByUser(user.id, "manual")).filter(
      (t) => t.siteId === site.id,
    );
    if (prefersJson(c)) {
      return c.json({ site, tokens });
    }

    const pageProps = await adminPageProps(c);
    return c.html(
      renderAdminTokensPage({
        site,
        tokens,
        serverBaseUrl: config.serverBaseUrl,
        statusFilter,
        notice: resolveNotice(takeNotice(c).get("notice")),
        ...pageProps,
      }),
    );
  }

  app.get("/admin/sites/:handle/tokens/", (c) => tokensPage(c, "all"));
  app.get("/admin/sites/:handle/tokens/active/", (c) => tokensPage(c, "active"));
  app.get("/admin/sites/:handle/tokens/revoked/", (c) => tokensPage(c, "revoked"));

  app.post("/admin/sites/:handle/tokens/", async (c) => {
    const site = c.get("site");
    const { isJsonBody, name, scopes } = await readMintBody(c);
    return mintForSite(c, site, { name, scopes, isJsonBody });
  });

  app.get("/admin/tokens", requireAdminSession, async (c) => {
    const user = c.get("sessionUser");
    const { tokens: tokenRepo, sites: siteRepo } = getAppRepos(c);

    if (prefersJson(c)) {
      return c.json({ tokens: await tokenRepo.listByUser(user.id, "manual") });
    }

    const sites = await siteRepo.listByUser(user.id);
    const target = sites.find((s) => s.isDefault) ?? sites[0];
    if (!target) return c.redirect("/admin/sites", 302);

    return c.redirect(siteTokensPath(target.slug), 302);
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
      return adminError(c, {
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
  const tokenReturnPath = async (c: Context<AppEnv>, token: AccessTokenRecord) => {
    if (!token.siteId) return "/admin/sites";
    const site = await getAppRepos(c)
      .sites.findByIdForUser(token.siteId, token.userId)
      .catch(() => null);
    return site ? siteTokensPath(site.slug) : "/admin/sites";
  };

  const tokenNotFound = (c: Context<AppEnv>) =>
    adminError(c, {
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
    if (!token || token.clientId !== null || !(await tokenRepo.revoke(token.id, user.id))) {
      return tokenNotFound(c);
    }
    if (prefersJson(c)) {
      return c.json({ revoked: true }, 200);
    }
    return redirectWithNotice(c, await tokenReturnPath(c, token), "token_revoked");
  });

  const handleDeleteToken = async (c: Context<AppEnv>) => {
    const user = c.get("sessionUser");
    const tokenRepo = getAppRepos(c).tokens;
    const token = await tokenRepo.findByIdForUser(c.req.param("id") ?? "", user.id);
    if (!token || token.clientId !== null || !(await tokenRepo.delete(token.id, user.id))) {
      return tokenNotFound(c);
    }
    if (prefersJson(c) || c.req.method === "DELETE") {
      return c.json({ deleted: true }, 200);
    }
    return redirectWithNotice(c, await tokenReturnPath(c, token), "token_deleted");
  };

  app.post("/admin/tokens/:id/delete", requireAdminSession, requireAdminCsrf, handleDeleteToken);
  app.delete("/admin/tokens/:id", requireAdminSession, requireAdminCsrf, handleDeleteToken);

  return app;
}
