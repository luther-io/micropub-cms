import { Hono } from "hono";
import type { Bindings } from "./env";
import { createGitHubOAuthClient, type GitHubOAuthClient } from "./auth/github";
import { createAdminRoutes } from "./routes/admin";
import { healthRoute } from "./routes/health";

export interface AppDeps {
  githubClient?: GitHubOAuthClient;
}

export function createApp(deps: AppDeps = {}): Hono<{ Bindings: Bindings }> {
  const app = new Hono<{ Bindings: Bindings }>();
  const githubClient = deps.githubClient ?? createGitHubOAuthClient();

  app.route("/", healthRoute);
  app.route("/", createAdminRoutes({ githubClient }));

  return app;
}
