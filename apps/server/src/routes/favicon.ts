import { Hono, type Context } from "hono";
import type { AppEnv } from "../context";
import { BRAND_MARK_SVG, FAVICON_PATH } from "../ui/brand-mark";

export const faviconRoute = new Hono<AppEnv>();

const serveFavicon = (c: Context<AppEnv>) =>
  c.body(BRAND_MARK_SVG, 200, {
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Cache-Control": "public, max-age=86400",
  });

faviconRoute.get(FAVICON_PATH, serveFavicon);
// Browsers request /favicon.ico for responses without a <link rel="icon">, such as JSON.
faviconRoute.get("/favicon.ico", serveFavicon);
