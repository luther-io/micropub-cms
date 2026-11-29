import { Hono } from "hono";
import { sha256Base64Url, signPayload, timingSafeEqual, verifyPayload } from "../crypto";
import type { Bindings } from "../env";
import { parseConfig } from "../env";
import { D1SiteRepository, type SiteRecord } from "../sites/site-repo";
import { escapeHtml, renderHtmlPage } from "../ui/html";
import { D1AuthCodeRepository } from "./auth-code-repo";
import { requireBearerToken, type AuthTokenVariables } from "./bearer";
import {
  getSessionUser,
  noStoreHeaders,
  requireAdminSession,
  type SessionVariables,
} from "./session";
import { D1TokenRepository, normalizeScopes } from "./token-repo";

const SUPPORTED_SCOPES = ["create", "update", "delete", "media", "read", "draft"];

interface ConsentCsrfPayload {
  purpose: "indieauth_consent";
  userId: string;
  clientId: string;
  redirectUri: string;
  exp: number;
}

function isValidHttpUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function hasMatchingOrigin(clientId: string, redirectUri: string): boolean {
  try {
    return new URL(clientId).origin === new URL(redirectUri).origin;
  } catch {
    return false;
  }
}

export function createIndieAuthRoutes(): Hono<{
  Bindings: Bindings;
  Variables: SessionVariables & AuthTokenVariables;
}> {
  const app = new Hono<{
    Bindings: Bindings;
    Variables: SessionVariables & AuthTokenVariables;
  }>();

  app.use("/auth", noStoreHeaders);
  app.use("/token", noStoreHeaders);

  app.get("/.well-known/oauth-authorization-server", (c) => {
    const config = parseConfig(c.env);
    return c.json({
      issuer: config.serverBaseUrl,
      authorization_endpoint: `${config.serverBaseUrl}/auth`,
      token_endpoint: `${config.serverBaseUrl}/token`,
      revocation_endpoint: `${config.serverBaseUrl}/token`,
      code_challenge_methods_supported: ["S256"],
      scopes_supported: SUPPORTED_SCOPES,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
    });
  });

  app.get("/", (c) => {
    const config = parseConfig(c.env);
    const metadataUrl = `${config.serverBaseUrl}/.well-known/oauth-authorization-server`;
    const authUrl = `${config.serverBaseUrl}/auth`;
    const tokenUrl = `${config.serverBaseUrl}/token`;
    const micropubUrl = `${config.serverBaseUrl}/micropub`;

    c.header(
      "Link",
      [
        `<${metadataUrl}>; rel="indieauth-metadata"`,
        `<${authUrl}>; rel="authorization_endpoint"`,
        `<${tokenUrl}>; rel="token_endpoint"`,
        `<${micropubUrl}>; rel="micropub"`,
      ].join(", "),
    );

    return c.html(
      `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Micropub CMS</title>
  <link rel="indieauth-metadata" href="${escapeHtml(metadataUrl)}" />
  <link rel="authorization_endpoint" href="${escapeHtml(authUrl)}" />
  <link rel="token_endpoint" href="${escapeHtml(tokenUrl)}" />
  <link rel="micropub" href="${escapeHtml(micropubUrl)}" />
</head>
<body>
  <h1>Micropub CMS</h1>
  <p>This server supports IndieAuth 1.1 and W3C Micropub. <a href="/admin">Admin</a></p>
</body>
</html>`,
    );
  });

  app.get("/auth", async (c) => {
    const config = parseConfig(c.env);
    const responseType = c.req.query("response_type");
    const clientId = c.req.query("client_id");
    const redirectUri = c.req.query("redirect_uri");
    const state = c.req.query("state");
    const codeChallenge = c.req.query("code_challenge");
    const codeChallengeMethod = c.req.query("code_challenge_method");
    const scope = c.req.query("scope")?.trim() || "create";

    if (
      responseType !== "code" ||
      !isValidHttpUrl(clientId) ||
      !isValidHttpUrl(redirectUri) ||
      !hasMatchingOrigin(clientId, redirectUri) ||
      !state ||
      !codeChallenge ||
      codeChallengeMethod !== "S256"
    ) {
      return c.json(
        {
          error: "invalid_request",
          error_description:
            "Expected IndieAuth 1.1 PKCE parameters: response_type=code, client_id, redirect_uri, state, code_challenge, code_challenge_method=S256",
        },
        400,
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

    const siteRepo = new D1SiteRepository(c.env.DB);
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

    const siteField =
      sites.length > 0
        ? `<label>Site
            <select name="site_id">
              <option value="">Default site (or use mp-destination)</option>
              ${sites
                .map(
                  (s) =>
                    `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.siteUrl)})</option>`,
                )
                .join("")}
            </select>
          </label>`
        : "";

    return c.html(
      renderHtmlPage(
        "Authorize Application — Micropub CMS",
        `<h1>Authorize Application</h1>
        <p>Signed in as <strong>${escapeHtml(user.username)}</strong>.</p>
        <div class="card">
          <p><strong>Client:</strong> <code>${escapeHtml(clientId)}</code></p>
          <p><strong>Redirect URI:</strong> <code>${escapeHtml(redirectUri)}</code></p>
          <p><strong>Requested Scopes:</strong> <code>${escapeHtml(scope)}</code></p>
          <form method="post" action="/auth">
            <input type="hidden" name="csrf_token" value="${escapeHtml(csrfToken)}" />
            <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
            <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
            <input type="hidden" name="state" value="${escapeHtml(state)}" />
            <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
            <input type="hidden" name="code_challenge_method" value="${escapeHtml(codeChallengeMethod)}" />
            <input type="hidden" name="scope" value="${escapeHtml(scope)}" />
            ${siteField}
            <button type="submit" name="decision" value="approve">Approve</button>
            <button type="submit" name="decision" value="deny">Deny</button>
          </form>
        </div>`,
      ),
    );
  });

  app.post("/auth", requireAdminSession, async (c) => {
    const config = parseConfig(c.env);
    const user = c.get("sessionUser");
    const body = (await c.req.parseBody()) as Record<string, unknown>;

    const csrfToken = String(body.csrf_token ?? "");
    const clientId = String(body.client_id ?? "");
    const redirectUri = String(body.redirect_uri ?? "");
    const state = String(body.state ?? "");
    const codeChallenge = String(body.code_challenge ?? "");
    const codeChallengeMethod = String(body.code_challenge_method ?? "");
    const scope = String(body.scope ?? "").trim() || "create";
    const siteIdRaw = String(body.site_id ?? "").trim();
    const decision = String(body.decision ?? "approve");

    if (
      !isValidHttpUrl(clientId) ||
      !isValidHttpUrl(redirectUri) ||
      !hasMatchingOrigin(clientId, redirectUri) ||
      !state
    ) {
      return c.json(
        { error: "invalid_request", error_description: "Invalid client_id or redirect_uri" },
        400,
      );
    }

    const csrf = await verifyPayload<ConsentCsrfPayload>(csrfToken, config.sessionSecret);
    if (
      !csrf ||
      csrf.purpose !== "indieauth_consent" ||
      csrf.userId !== user.id ||
      csrf.clientId !== clientId ||
      csrf.redirectUri !== redirectUri
    ) {
      return c.json(
        { error: "invalid_request", error_description: "Invalid consent CSRF token" },
        403,
      );
    }

    const callbackUrl = new URL(redirectUri);
    if (decision === "deny") {
      callbackUrl.searchParams.set("error", "access_denied");
      callbackUrl.searchParams.set("state", state);
      return c.redirect(callbackUrl.toString(), 302);
    }

    if (!codeChallenge || codeChallengeMethod !== "S256") {
      return c.json({ error: "invalid_request", error_description: "PKCE S256 is required" }, 400);
    }

    const siteRepo = new D1SiteRepository(c.env.DB);
    let chosenSite: SiteRecord | null = null;
    if (siteIdRaw) {
      const site = await siteRepo.findByIdForUser(siteIdRaw, user.id);
      if (!site) {
        return c.json(
          { error: "invalid_request", error_description: "Invalid site selection" },
          400,
        );
      }
      chosenSite = site;
    }

    const activeSite = chosenSite ?? (await siteRepo.findDefaultForUser(user.id));
    const me = activeSite?.siteUrl ?? config.serverBaseUrl;

    const authCodeRepo = new D1AuthCodeRepository(c.env.DB);
    const { code } = await authCodeRepo.createCode({
      userId: user.id,
      siteId: chosenSite?.id ?? null,
      clientId,
      redirectUri,
      scope: normalizeScopes(scope).join(" "),
      codeChallenge,
      codeChallengeMethod,
      me,
    });

    callbackUrl.searchParams.set("code", code);
    callbackUrl.searchParams.set("state", state);
    callbackUrl.searchParams.set("iss", config.serverBaseUrl);
    return c.redirect(callbackUrl.toString(), 302);
  });

  app.post("/token", async (c) => {
    const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
    const body = contentType.includes("application/json")
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);

    const action = typeof body.action === "string" ? body.action.trim() : "";
    const tokenRepo = new D1TokenRepository(c.env.DB);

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

    const authCodeRepo = new D1AuthCodeRepository(c.env.DB);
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

    const clientHost = new URL(clientId).hostname;
    const scopes = normalizeScopes(record.scope);
    const { plaintext, record: tokenRecord } = await tokenRepo.mintToken({
      userId: record.userId,
      siteId: record.siteId,
      name: `IndieAuth (${clientHost})`,
      scopes: scopes.length > 0 ? scopes : ["create"],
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
    const config = parseConfig(c.env);
    const authToken = c.get("authToken");
    const siteRepo = new D1SiteRepository(c.env.DB);
    const site = authToken.siteId
      ? await siteRepo.findByIdForUser(authToken.siteId, authToken.userId)
      : await siteRepo.findDefaultForUser(authToken.userId);

    return c.json({
      me: site?.siteUrl ?? config.serverBaseUrl,
      client_id: authToken.clientId,
      scope: authToken.scopes.join(" "),
    });
  });

  return app;
}
