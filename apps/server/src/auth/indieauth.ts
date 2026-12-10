import { Hono, type Context } from "hono";
import { getAppConfig, getAppRepos, type AppEnv } from "../context";
import { sha256Base64Url, signPayload, timingSafeEqual, verifyPayload } from "../crypto";
import { isHttpUrl } from "../http-url";
import { signInAddress, siteIssuer } from "../sites/handle";
import type { SiteRecord } from "../sites/site-repo";
import {
  renderErrorPage,
  renderHomePage,
  renderIndieAuthConsentPage,
  renderSiteProfilePage,
} from "../ui";
import { requireBearerToken } from "./bearer";
import { getSessionUser, noStoreHeaders, requireAdminSession, wantsJsonResponse } from "./session";
import {
  DEFAULT_INDIEAUTH_SCOPE,
  normalizeScopes,
  SUPPORTED_TOKEN_SCOPES,
  TOKEN_SCOPE_VALUES,
} from "./token-repo";

interface ConsentCsrfPayload {
  purpose: "indieauth_consent";
  userId: string;
  clientId: string;
  redirectUri: string;
  exp: number;
}

function hasMatchingOrigin(clientId: string, redirectUri: string): boolean {
  try {
    return new URL(clientId).origin === new URL(redirectUri).origin;
  } catch {
    return false;
  }
}

function indieAuthErrorResponse(
  c: Context,
  status: 400 | 403,
  error: string,
  description: string,
  heading = "Authorization failed",
): Response | Promise<Response> {
  if (wantsJsonResponse(c)) {
    return c.json({ error, error_description: description }, status);
  }
  return c.html(
    renderErrorPage({
      heading,
      message: description,
      backHref: "/admin",
      backLabel: "Return to Admin",
    }),
    status,
  );
}

const firstValue = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);

/**
 * Shared consent decision for both the CMS-wide and per-Site authorization endpoints.
 * The Site is already resolved and confirmed to belong to the signed-in user; `me` and
 * `iss` identify that Site's sign-in address.
 */
async function finalizeConsent(
  c: Context<AppEnv>,
  body: Record<string, unknown>,
  site: SiteRecord | null,
  me: string,
  iss: string,
): Promise<Response> {
  const config = getAppConfig(c);
  const user = c.get("sessionUser");
  const { authCodes: authCodeRepo } = getAppRepos(c);

  const csrfToken = String(firstValue(body.csrf_token) ?? "");
  const clientId = String(firstValue(body.client_id) ?? "");
  const redirectUri = String(firstValue(body.redirect_uri) ?? "");
  const state = String(firstValue(body.state) ?? "");
  const codeChallenge = String(firstValue(body.code_challenge) ?? "");
  const codeChallengeMethod = String(firstValue(body.code_challenge_method) ?? "");
  const rawScopes = Array.isArray(body.scope)
    ? body.scope.map(String)
    : typeof body.scope === "string"
      ? body.scope
      : "";
  const hasExplicitScopeField = body.scope !== undefined || body.scope_submitted === "1";
  const parsedScopes = hasExplicitScopeField
    ? normalizeScopes(rawScopes)
    : [DEFAULT_INDIEAUTH_SCOPE];
  const decision = String(firstValue(body.decision) ?? "approve");

  if (
    !isHttpUrl(clientId) ||
    !isHttpUrl(redirectUri) ||
    !hasMatchingOrigin(clientId, redirectUri) ||
    !state
  ) {
    return indieAuthErrorResponse(c, 400, "invalid_request", "Invalid client_id or redirect_uri");
  }

  const csrf = await verifyPayload<ConsentCsrfPayload>(csrfToken, config.sessionSecret);
  if (
    !csrf ||
    csrf.purpose !== "indieauth_consent" ||
    csrf.userId !== user.id ||
    csrf.clientId !== clientId ||
    csrf.redirectUri !== redirectUri
  ) {
    return indieAuthErrorResponse(
      c,
      403,
      "invalid_request",
      "Invalid or expired authorization consent CSRF token",
    );
  }

  const callbackUrl = new URL(redirectUri);
  if (decision === "deny") {
    callbackUrl.searchParams.set("error", "access_denied");
    callbackUrl.searchParams.set("state", state);
    return c.redirect(callbackUrl.toString(), 302);
  }

  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return indieAuthErrorResponse(c, 400, "invalid_request", "PKCE S256 is required");
  }

  const unsupportedScopes = parsedScopes.filter((s) => !SUPPORTED_TOKEN_SCOPES.has(s));
  if (parsedScopes.length === 0 || unsupportedScopes.length > 0) {
    return indieAuthErrorResponse(
      c,
      400,
      "invalid_scope",
      parsedScopes.length === 0
        ? "Select at least one scope to authorize."
        : `Unsupported scope(s): ${unsupportedScopes.join(", ")}`,
      "Invalid scope selection",
    );
  }
  const scope = parsedScopes.join(" ");

  if (!site) {
    return indieAuthErrorResponse(c, 400, "invalid_request", "Choose a site to authorize");
  }

  const { code } = await authCodeRepo.createCode({
    userId: user.id,
    siteId: site.id,
    clientId,
    redirectUri,
    scope: normalizeScopes(scope).join(" "),
    codeChallenge,
    codeChallengeMethod,
    me,
  });

  callbackUrl.searchParams.set("code", code);
  callbackUrl.searchParams.set("state", state);
  callbackUrl.searchParams.set("iss", iss);
  return c.redirect(callbackUrl.toString(), 302);
}

/** Validates the IndieAuth 1.1 PKCE authorization request parameters shared by /auth routes. */
function readAuthRequest(c: Context<AppEnv>): {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
} | null {
  const responseType = c.req.query("response_type");
  const clientId = c.req.query("client_id");
  const redirectUri = c.req.query("redirect_uri");
  const state = c.req.query("state");
  const codeChallenge = c.req.query("code_challenge");
  const codeChallengeMethod = c.req.query("code_challenge_method");
  const scope = c.req.query("scope")?.trim() || DEFAULT_INDIEAUTH_SCOPE;
  if (
    responseType !== "code" ||
    !isHttpUrl(clientId) ||
    !isHttpUrl(redirectUri) ||
    !hasMatchingOrigin(clientId, redirectUri) ||
    !state ||
    !codeChallenge ||
    codeChallengeMethod !== "S256"
  ) {
    return null;
  }
  return { clientId, redirectUri, state, codeChallenge, codeChallengeMethod, scope };
}

export function createIndieAuthRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/auth", noStoreHeaders);
  app.use("/token", noStoreHeaders);
  app.use("/sites/*", noStoreHeaders);

  app.get("/.well-known/oauth-authorization-server", (c) => {
    const config = getAppConfig(c);
    return c.json({
      issuer: config.serverBaseUrl,
      authorization_endpoint: `${config.serverBaseUrl}/auth`,
      token_endpoint: `${config.serverBaseUrl}/token`,
      revocation_endpoint: `${config.serverBaseUrl}/token`,
      code_challenge_methods_supported: ["S256"],
      scopes_supported: TOKEN_SCOPE_VALUES,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
    });
  });

  app.get("/", (c) => {
    const config = getAppConfig(c);
    const metadataUrl = `${config.serverBaseUrl}/.well-known/oauth-authorization-server`;
    const authUrl = `${config.serverBaseUrl}/auth`;
    const tokenUrl = `${config.serverBaseUrl}/token`;
    const micropubUrl = `${config.serverBaseUrl}/micropub`;

    const headLinks = [
      { rel: "indieauth-metadata", href: metadataUrl },
      { rel: "authorization_endpoint", href: authUrl },
      { rel: "token_endpoint", href: tokenUrl },
      { rel: "micropub", href: micropubUrl },
    ] as const;

    c.header("Link", headLinks.map((link) => `<${link.href}>; rel="${link.rel}"`).join(", "));

    return c.html(renderHomePage({ serverBaseUrl: config.serverBaseUrl, headLinks }));
  });

  app.get("/auth", async (c) => {
    const config = getAppConfig(c);
    const responseType = c.req.query("response_type");
    const clientId = c.req.query("client_id");
    const redirectUri = c.req.query("redirect_uri");
    const state = c.req.query("state");
    const codeChallenge = c.req.query("code_challenge");
    const codeChallengeMethod = c.req.query("code_challenge_method");
    const scope = c.req.query("scope")?.trim() || DEFAULT_INDIEAUTH_SCOPE;

    if (
      responseType !== "code" ||
      !isHttpUrl(clientId) ||
      !isHttpUrl(redirectUri) ||
      !hasMatchingOrigin(clientId, redirectUri) ||
      !state ||
      !codeChallenge ||
      codeChallengeMethod !== "S256"
    ) {
      return indieAuthErrorResponse(
        c,
        400,
        "invalid_request",
        "Expected IndieAuth 1.1 PKCE parameters: response_type=code, client_id, redirect_uri, state, code_challenge, code_challenge_method=S256",
        "Invalid authorization request",
      );
    }

    const user = await getSessionUser(c, config);
    if (!user) {
      const url = new URL(c.req.url);
      return c.redirect(
        `/login?return_to=${encodeURIComponent(`${url.pathname}${url.search}`)}`,
        302,
      );
    }

    const siteRepo = getAppRepos(c).sites;
    const sites = await siteRepo.listByUser(user.id);
    const csrfToken = await signPayload<ConsentCsrfPayload>(
      {
        purpose: "indieauth_consent",
        userId: user.id,
        clientId,
        redirectUri,
        exp: Date.now() + 10 * 60 * 1000,
      },
      config.sessionSecret,
    );

    const requestedScopes = normalizeScopes(scope).filter((s) => SUPPORTED_TOKEN_SCOPES.has(s));

    return c.html(
      renderIndieAuthConsentPage({
        username: user.username,
        clientId,
        redirectUri,
        state,
        codeChallenge,
        codeChallengeMethod,
        requestedScopes: requestedScopes.length > 0 ? requestedScopes : [DEFAULT_INDIEAUTH_SCOPE],
        sites,
        defaultSiteId: (sites.find((site) => site.isDefault) ?? sites[0])?.id ?? null,
        consentCsrfToken: csrfToken,
      }),
    );
  });

  app.post("/auth", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const body = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
    const decision = String(firstValue(body.decision) ?? "approve");
    const siteIdRaw = String(firstValue(body.site_id) ?? "").trim();
    const chosenSite = siteIdRaw
      ? await getAppRepos(c).sites.findByIdForUser(siteIdRaw, user.id)
      : null;
    // Deny does not need a Site; approval does.
    if (decision !== "deny") {
      if (!siteIdRaw) {
        return indieAuthErrorResponse(c, 400, "invalid_request", "Choose a site to authorize");
      }
      if (!chosenSite) {
        return indieAuthErrorResponse(c, 400, "invalid_request", "Invalid site selection");
      }
    }
    return finalizeConsent(
      c,
      body,
      chosenSite,
      chosenSite ? signInAddress(config.serverBaseUrl, chosenSite.slug) : "",
      chosenSite ? siteIssuer(config.serverBaseUrl, chosenSite.slug) : "",
    );
  });

  app.post("/token", async (c) => {
    const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
    const body = contentType.includes("application/json")
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    const action = typeof body.action === "string" ? body.action.trim() : "";
    const { tokens: tokenRepo, authCodes: authCodeRepo } = getAppRepos(c);

    if (action === "revoke" && typeof body.token === "string") {
      await tokenRepo.revokeByPlaintext(body.token.trim());
      return c.json({}, 200);
    }

    const grantType = String(body.grant_type ?? "");
    const code = String(body.code ?? "");
    const clientId = String(body.client_id ?? "");
    const redirectUri = String(body.redirect_uri ?? "");
    const codeVerifier = String(body.code_verifier ?? "");

    if (grantType !== "authorization_code" || !code || !clientId || !redirectUri || !codeVerifier) {
      return c.json(
        {
          error: "invalid_request",
          error_description:
            "Expected grant_type=authorization_code, code, client_id, redirect_uri, code_verifier",
        },
        400,
      );
    }

    const record = await authCodeRepo.consumeCode(code);
    if (!record) {
      return c.json(
        {
          error: "invalid_grant",
          error_description: "Invalid, expired, or already used authorization code",
        },
        400,
      );
    }

    if (record.clientId !== clientId || record.redirectUri !== redirectUri) {
      return c.json(
        { error: "invalid_grant", error_description: "client_id or redirect_uri mismatch" },
        400,
      );
    }

    const computedChallenge = await sha256Base64Url(codeVerifier);
    if (!timingSafeEqual(computedChallenge, record.codeChallenge)) {
      return c.json({ error: "invalid_grant", error_description: "PKCE verification failed" }, 400);
    }

    if (!record.siteId) {
      return c.json(
        { error: "invalid_grant", error_description: "Authorization code has no site" },
        400,
      );
    }

    const clientHost = new URL(clientId).hostname;
    const scopes = normalizeScopes(record.scope);
    const { plaintext, record: tokenRecord } = await tokenRepo.mintToken({
      userId: record.userId,
      siteId: record.siteId,
      name: `IndieAuth (${clientHost})`,
      scopes: scopes.length > 0 ? scopes : [DEFAULT_INDIEAUTH_SCOPE],
      clientId: record.clientId,
    });

    return c.json(
      {
        access_token: plaintext,
        token_type: "Bearer",
        scope: tokenRecord.scopes.join(" "),
        me: record.me,
      },
      200,
    );
  });

  app.get("/token", requireBearerToken([]), async (c) => {
    const config = getAppConfig(c);
    const siteRepo = getAppRepos(c).sites;
    const authToken = c.get("authToken");
    const site = await siteRepo.findByIdForUser(authToken.siteId, authToken.userId);

    return c.json({
      me: site ? signInAddress(config.serverBaseUrl, site.slug) : config.serverBaseUrl,
      client_id: authToken.clientId,
      scope: authToken.scopes.join(" "),
    });
  });

  // Per-Site sign-in addresses: each Site advertises its own IndieAuth metadata and
  // authorization endpoint on the shared CMS host (see ADR 0003).
  app.get("/sites/:handle", async (c) => {
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle"));
    if (!site) return c.notFound();
    return c.redirect(`/sites/${site.slug}/${new URL(c.req.url).search}`, 301);
  });

  app.get("/sites/:handle/", async (c) => {
    const config = getAppConfig(c);
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle"));
    if (!site) {
      return c.html(
        renderErrorPage({
          heading: "Site not found",
          message: "No site uses this sign-in address.",
          backHref: "/",
          backLabel: "Back to the CMS",
        }),
        404,
      );
    }
    const headLinks = [
      {
        rel: "indieauth-metadata",
        href: `${config.serverBaseUrl}/sites/${site.slug}/.well-known/oauth-authorization-server`,
      },
      { rel: "micropub", href: `${config.serverBaseUrl}/micropub` },
    ] as const;
    c.header("Link", headLinks.map((l) => `<${l.href}>; rel="${l.rel}"`).join(", "));
    return c.html(
      renderSiteProfilePage({
        siteName: site.name,
        publishedSiteUrl: site.siteUrl,
        headLinks,
      }),
    );
  });

  app.get("/sites/:handle/.well-known/oauth-authorization-server", async (c) => {
    const config = getAppConfig(c);
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle"));
    if (!site) {
      return c.json({ error: "not_found", error_description: "Unknown site handle" }, 404);
    }
    return c.json({
      issuer: siteIssuer(config.serverBaseUrl, site.slug),
      authorization_endpoint: `${config.serverBaseUrl}/sites/${site.slug}/auth`,
      token_endpoint: `${config.serverBaseUrl}/token`,
      revocation_endpoint: `${config.serverBaseUrl}/token`,
      code_challenge_methods_supported: ["S256"],
      scopes_supported: TOKEN_SCOPE_VALUES,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
    });
  });

  app.get("/sites/:handle/auth", async (c) => {
    const config = getAppConfig(c);
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle"));
    if (!site) {
      return c.html(
        renderErrorPage({
          heading: "Site not found",
          message: "No site uses this sign-in address.",
          backHref: "/",
          backLabel: "Back to the CMS",
        }),
        404,
      );
    }

    const params = readAuthRequest(c);
    if (!params) {
      return indieAuthErrorResponse(
        c,
        400,
        "invalid_request",
        "Expected IndieAuth 1.1 PKCE parameters: response_type=code, client_id, redirect_uri, state, code_challenge, code_challenge_method=S256",
        "Invalid authorization request",
      );
    }

    const user = await getSessionUser(c, config);
    if (!user) {
      const url = new URL(c.req.url);
      return c.redirect(
        `/login?return_to=${encodeURIComponent(`${url.pathname}${url.search}`)}`,
        302,
      );
    }
    if (site.userId !== user.id) {
      return c.html(
        renderErrorPage({
          heading: "Site not found",
          message: "No site uses this sign-in address.",
          backHref: "/admin",
          backLabel: "Return to Admin",
        }),
        404,
      );
    }

    const csrfToken = await signPayload<ConsentCsrfPayload>(
      {
        purpose: "indieauth_consent",
        userId: user.id,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        exp: Date.now() + 10 * 60 * 1000,
      },
      config.sessionSecret,
    );
    const requestedScopes = normalizeScopes(params.scope).filter((s) =>
      SUPPORTED_TOKEN_SCOPES.has(s),
    );
    return c.html(
      renderIndieAuthConsentPage({
        username: user.username,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        state: params.state,
        codeChallenge: params.codeChallenge,
        codeChallengeMethod: params.codeChallengeMethod,
        requestedScopes: requestedScopes.length > 0 ? requestedScopes : [DEFAULT_INDIEAUTH_SCOPE],
        sites: [],
        defaultSiteId: null,
        consentCsrfToken: csrfToken,
        lockedSite: site,
        formAction: `/sites/${site.slug}/auth`,
      }),
    );
  });

  app.post("/sites/:handle/auth", requireAdminSession, async (c) => {
    const config = getAppConfig(c);
    const user = c.get("sessionUser");
    const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle"));
    if (!site || site.userId !== user.id) {
      return indieAuthErrorResponse(c, 400, "invalid_request", "Invalid site selection");
    }
    const body = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
    return finalizeConsent(
      c,
      body,
      site,
      signInAddress(config.serverBaseUrl, site.slug),
      siteIssuer(config.serverBaseUrl, site.slug),
    );
  });

  return app;
}
