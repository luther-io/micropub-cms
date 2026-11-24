import { Hono } from "hono";
import { randomHex, timingSafeEqual } from "../crypto";
import type { Bindings } from "../env";
import { parseConfig } from "../env";
import type { GitHubOAuthClient } from "../auth/github";
import {
  clearSessionCookie,
  getSessionUser,
  readAndClearOAuthStateCookie,
  requireAdminSession,
  sanitizeReturnTo,
  setOAuthStateCookie,
  setSessionCookie,
  type SessionVariables,
} from "../auth/session";
import { D1UserRepository } from "../auth/user-repo";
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

  return app;
}
