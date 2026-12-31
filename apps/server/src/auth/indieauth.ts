import { redirectToLogin } from "./browser-state";
import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import { getAppConfig, getAppRepos, type AppEnv } from "../context";
import { sha256Base64Url, signPayload, timingSafeEqual, verifyPayload } from "../crypto";
import { isHttpUrl, parseHttpUrl } from "../http-url";
import { defaultSiteUrl, signInAddress } from "../sites/handle";
import {
  renderErrorPage,
  renderHomePage,
  renderIndieAuthConsentPage,
  renderSiteChoicePage,
  renderSiteProfilePage,
  renderUserProfilePage,
} from "../ui";
import { requireBearerToken } from "./bearer";
import {
  getSessionUser,
  noStoreHeaders,
  requireAdminSession,
  SESSION_COOKIE_NAME,
  wantsJsonResponse,
} from "./session";
import {
  DEFAULT_INDIEAUTH_SCOPE,
  normalizeScopes,
  SUPPORTED_TOKEN_SCOPES,
  TOKEN_SCOPE_VALUES,
  TokenSiteChangedError,
} from "./token-repo";

interface ConsentCsrfPayload {
  purpose: "indieauth_consent";
  sessionHash: string;
  userId: string;
  siteId: string;
  siteAuthRevision: number;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  exp: number;
}

const METADATA_PATH = "/.well-known/oauth-authorization-server";

function discoveryLinks(c: Context<AppEnv>) {
  const { serverBaseUrl } = getAppConfig(c);
  const links = [
    { rel: "indieauth-metadata", href: `${serverBaseUrl}${METADATA_PATH}` },
    { rel: "micropub", href: `${serverBaseUrl}/micropub` },
  ];
  c.header("Link", links.map(({ href, rel }) => `<${href}>; rel="${rel}"`).join(", "));
  return links;
}

async function profileUrl(c: Context<AppEnv>, userId: string): Promise<string> {
  const id = await getAppRepos(c).users.getOrCreateProfileId(userId);
  return `${getAppConfig(c).serverBaseUrl}/profiles/${id}/`;
}

function sessionHash(c: Context<AppEnv>) {
  return sha256Base64Url(getCookie(c, SESSION_COOKIE_NAME)!);
}

async function signInSites(c: Context<AppEnv>, userId: string) {
  const { serverBaseUrl: base } = getAppConfig(c);
  const sites = await getAppRepos(c).sites.listByUser(userId);
  const me = parseHttpUrl(c.req.query("me") ?? base)?.href;
  if (!me) return [];
  if (me === base || me === `${base}/`) return sites;

  // A published URL must never override a CMS handle or another user's profile.
  if (me.startsWith(`${base}/profiles/`)) {
    return me === (await profileUrl(c, userId)) ? sites : [];
  }
  const address = me.replace(/\/$/, "");
  if (me.startsWith(`${base}/sites/`)) {
    return sites.filter((site) => address === defaultSiteUrl(base, site.slug));
  }
  return sites.filter((site) => address === site.siteUrl);
}

function isValidRedirect(clientId: string, redirectUri: string): boolean {
  const client = new URL(clientId);
  const redirect = new URL(redirectUri);
  return (
    client.origin === redirect.origin &&
    !client.username &&
    !client.password &&
    !clientId.includes("#") &&
    !redirect.username &&
    !redirect.password &&
    !redirectUri.includes("#") &&
    !["iss", "code", "error", "state"].some((key) => redirect.searchParams.has(key))
  );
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

/** Finalize consent for the Site owned by the signed-in user. */
async function finalizeConsent(
  c: Context<AppEnv>,
  body: Record<string, unknown>,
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
  const decision = body.decision;

  if (
    !isHttpUrl(clientId) ||
    !isHttpUrl(redirectUri) ||
    !isValidRedirect(clientId, redirectUri) ||
    !state ||
    (body.iss !== undefined && body.iss !== config.serverBaseUrl) ||
    (decision !== "approve" && decision !== "deny")
  ) {
    return indieAuthErrorResponse(c, 400, "invalid_request", "Invalid authorization request");
  }

  const csrf = await verifyPayload<ConsentCsrfPayload>(csrfToken, config.sessionSecret);
  if (
    !csrf ||
    csrf.purpose !== "indieauth_consent" ||
    csrf.userId !== user.id ||
    csrf.sessionHash !== (await sessionHash(c)) ||
    csrf.state !== state ||
    csrf.codeChallenge !== codeChallenge ||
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

  const site = await getAppRepos(c).sites.findByIdForUser(csrf.siteId, user.id);
  const handle = c.req.param("handle");
  if (!site || (handle && handle !== site.slug) || csrf.siteAuthRevision !== site.authRevision) {
    return indieAuthErrorResponse(c, 400, "invalid_request", "Invalid site selection");
  }

  const callbackUrl = new URL(redirectUri);
  callbackUrl.searchParams.set("iss", config.serverBaseUrl);
  callbackUrl.searchParams.set("state", state);
  if (decision === "deny") {
    callbackUrl.searchParams.set("error", "access_denied");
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

  const grant = await authCodeRepo.createCode({
    userId: user.id,
    siteId: site.id,
    siteAuthRevision: site.authRevision,
    clientId,
    redirectUri,
    scope: normalizeScopes(scope).join(" "),
    codeChallenge,
    codeChallengeMethod,
    me: await profileUrl(c, user.id),
  });
  if (!grant) {
    return indieAuthErrorResponse(
      c,
      400,
      "invalid_request",
      "The Site's Sign-in Address changed. Start authorization again.",
    );
  }

  callbackUrl.searchParams.set("code", grant.code);
  return c.redirect(callbackUrl.toString(), 302);
}

/** Validates the IndieAuth 1.1 PKCE authorization request. */
function readAuthRequest(c: Context<AppEnv>): {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
} | null {
  const responseType = c.req.query("response_type");
  const clientId = c.req.query("client_id");
  const redirectUri = c.req.query("redirect_uri");
  const state = c.req.query("state");
  const codeChallenge = c.req.query("code_challenge");
  const codeChallengeMethod = c.req.query("code_challenge_method");
  const issuer = c.req.query("iss");
  if (
    (issuer !== undefined && issuer !== getAppConfig(c).serverBaseUrl) ||
    (c.req.queries("iss")?.length ?? 0) > 1 ||
    (c.req.queries("me")?.length ?? 0) > 1 ||
    responseType !== "code" ||
    !isHttpUrl(clientId) ||
    !isHttpUrl(redirectUri) ||
    !isValidRedirect(clientId, redirectUri) ||
    !state ||
    !codeChallenge ||
    !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) ||
    codeChallengeMethod !== "S256"
  ) {
    return null;
  }
  return { clientId, redirectUri, state, codeChallenge, codeChallengeMethod };
}

export function createIndieAuthRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/auth", noStoreHeaders);
  app.use("/token", noStoreHeaders);
  app.use("/sites/*", noStoreHeaders);
  app.use("/profiles/*", noStoreHeaders);

  app.get("/", (c) => c.html(renderHomePage(discoveryLinks(c))));
  app.get("/profiles/:id/", async (c) => {
    const id = c.req.param("id");
    if (!/^[a-f0-9]{32}$/.test(id) || !(await getAppRepos(c).users.hasProfile(id))) {
      return c.notFound();
    }
    c.header("Referrer-Policy", "no-referrer");
    return c.html(renderUserProfilePage(discoveryLinks(c)));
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

    if (
      grantType !== "authorization_code" ||
      !code ||
      !clientId ||
      !redirectUri ||
      !codeVerifier ||
      (body.iss !== undefined && body.iss !== getAppConfig(c).serverBaseUrl)
    ) {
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
    if (
      record.codeChallengeMethod !== "S256" ||
      !timingSafeEqual(computedChallenge, record.codeChallenge)
    ) {
      return c.json({ error: "invalid_grant", error_description: "PKCE verification failed" }, 400);
    }

    if (!record.siteId || record.siteAuthRevision === null) {
      return c.json(
        { error: "invalid_grant", error_description: "Start authorization again for this Site" },
        400,
      );
    }

    const clientHost = new URL(clientId).hostname;
    const scopes = normalizeScopes(record.scope);
    const me = await profileUrl(c, record.userId);
    try {
      const { plaintext, record: tokenRecord } = await tokenRepo.mintToken({
        userId: record.userId,
        siteId: record.siteId,
        siteAuthRevision: record.siteAuthRevision,
        name: `IndieAuth (${clientHost})`,
        scopes: scopes.length > 0 ? scopes : [DEFAULT_INDIEAUTH_SCOPE],
        clientId: record.clientId,
      });
      return c.json({
        access_token: plaintext,
        token_type: "Bearer",
        scope: tokenRecord.scopes.join(" "),
        me,
      });
    } catch (error) {
      if (!(error instanceof TokenSiteChangedError)) throw error;
      return c.json(
        { error: "invalid_grant", error_description: "Start authorization again for this Site" },
        400,
      );
    }
  });

  app.get("/token", requireBearerToken([]), async (c) => {
    const siteRepo = getAppRepos(c).sites;
    const authToken = c.get("authToken");
    const site = await siteRepo.findByIdForUser(authToken.siteId, authToken.userId);
    if (!site) return c.json({ error: "unauthorized" }, 401);

    return c.json({
      me: await profileUrl(c, authToken.userId),
      client_id: authToken.clientId,
      scope: authToken.scopes.join(" "),
    });
  });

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
    const publishedUrl = parseHttpUrl(site.siteUrl);
    const showPublishedUrl =
      publishedUrl &&
      !publishedUrl.username &&
      !publishedUrl.password &&
      site.siteUrl !== defaultSiteUrl(config.serverBaseUrl, site.slug);
    return c.html(
      renderSiteProfilePage({
        siteName: site.name,
        publishedSiteUrl: showPublishedUrl ? site.siteUrl : null,
        headLinks: discoveryLinks(c),
      }),
    );
  });

  // Keep previously discovered Site paths usable while all new discovery uses the CMS URLs.
  app.on("GET", [METADATA_PATH, `/sites/:handle${METADATA_PATH}`], async (c) => {
    const config = getAppConfig(c);
    const handle = c.req.param("handle");
    if (handle && !(await getAppRepos(c).sites.findByHandle(handle))) {
      return c.json({ error: "not_found", error_description: "Unknown site handle" }, 404);
    }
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

  const authPaths = ["/auth", "/sites/:handle/auth"];
  app.on("GET", authPaths, async (c) => {
    const config = getAppConfig(c);
    const handle = c.req.param("handle");
    const siteRepo = getAppRepos(c).sites;
    const legacySite = handle ? await siteRepo.findByHandle(handle) : null;
    if (handle && !legacySite) return c.notFound();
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
    if (!user) return redirectToLogin(c);
    const sites = legacySite ? [legacySite] : await signInSites(c, user.id);
    const base = config.serverBaseUrl;

    if (sites.length > 1) {
      // A missing me cannot distinguish CMS sign-in from a Site sign-in.
      return c.html(
        renderSiteChoicePage(
          new URL(params.clientId).host,
          sites.map((site) => {
            const query = new URL(c.req.url).searchParams;
            query.set("me", signInAddress(base, site.slug));
            return { name: site.name, handle: site.slug, href: `/auth?${query}` };
          }),
        ),
      );
    }
    const [site] = sites;
    if (!site || site.userId !== user.id) {
      return c.html(
        renderErrorPage({
          heading: "Site not found",
          message: "Check the sign-in address or add a site in Admin before connecting this app.",
          backHref: "/admin",
          backLabel: "Return to Admin",
        }),
        404,
      );
    }

    const csrfToken = await signPayload<ConsentCsrfPayload>(
      {
        purpose: "indieauth_consent",
        sessionHash: await sessionHash(c),
        state: params.state,
        codeChallenge: params.codeChallenge,
        userId: user.id,
        siteId: site.id,
        siteAuthRevision: site.authRevision,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        exp: Date.now() + 10 * 60 * 1000,
      },
      config.sessionSecret,
    );
    return c.html(
      renderIndieAuthConsentPage({
        username: user.username,
        clientId: params.clientId,
        redirectUri: params.redirectUri,
        state: params.state,
        codeChallenge: params.codeChallenge,
        codeChallengeMethod: params.codeChallengeMethod,
        consentCsrfToken: csrfToken,
        site,
        formAction: handle ? `/sites/${site.slug}/auth` : "/auth",
      }),
    );
  });

  app.on("POST", authPaths, requireAdminSession, async (c) => {
    const body = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
    return finalizeConsent(c, body);
  });

  return app;
}
