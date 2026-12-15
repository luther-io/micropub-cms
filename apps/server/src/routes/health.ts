import { Hono } from "hono";
import type { AppEnv } from "../context";
import { parseConfig } from "../env";

export const healthRoute = new Hono<AppEnv>();

healthRoute.get("/health", (c) => {
  try {
    parseConfig(c.env);
    return c.json({ status: "ok" }, 200);
  } catch {
    console.error("Health check failed: invalid configuration");
    return c.json(
      {
        status: "error",
        message: "Invalid configuration",
      },
      500,
    );
  }
});
