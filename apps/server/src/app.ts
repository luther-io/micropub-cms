import { Hono } from "hono";
import type { Bindings } from "./env";
import { requireBearerToken } from "./auth/bearer";
import { createGitHubOAuthClient, type GitHubOAuthClient } from "./auth/github";
import { createIndieAuthRoutes } from "./auth/indieauth";
import { createAdminRoutes } from "./routes/admin";
import { healthRoute } from "./routes/health";

export interface AppDeps {
  githubClient?: GitHubOAuthClient;
}

export function createApp(deps: AppDeps = {}): Hono<{ Bindings: Bindings }> {
  const app = new Hono<{ Bindings: Bindings }>();
  const githubClient = deps.githubClient ?? createGitHubOAuthClient();

  app.route("/", healthRoute);
  app.route("/", createIndieAuthRoutes());
  app.route("/", createAdminRoutes({ githubClient }));

  // Protected Micropub & Media endpoints (full handlers added in downstream issues).
  app.get("/micropub", requireBearerToken(["read", "create", "update"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );
  app.post("/micropub", requireBearerToken(["create", "update", "delete"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );
  app.get("/media", requireBearerToken(["media", "read", "create"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );
  app.post("/media", requireBearerToken(["media", "create"], "any"), (c) =>
    c.json({ error: "not_implemented" }, 501),
  );

  return app;
}
