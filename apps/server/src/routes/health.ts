import { Hono } from "hono";
import type { Bindings } from "../env";
import { parseConfig } from "../env";

export const healthRoute = new Hono<{ Bindings: Bindings }>();

healthRoute.get("/health", (c) => {
  try {
    parseConfig(c.env);
    return c.json({ status: "ok" }, 200);
  } catch (error) {
    console.error("Health check configuration error:", error);
    return c.json(
      {
        status: "error",
        message: "Invalid configuration",
      },
      500,
    );
  }
});
