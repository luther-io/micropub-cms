import type { Context, MiddlewareHandler } from "hono";
import { getAppRepos, type AppEnv, type AuthTokenVariables } from "../context";
import { hasRequiredScopes, insufficientScopeResponse } from "./guards";

export { hasRequiredScopes, type AuthTokenVariables };

export async function extractBearerToken(c: Context): Promise<string | null> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  if (c.req.method === "POST") {
    const contentType = c.req.header("Content-Type") ?? "";
    if (contentType.toLowerCase().includes("application/x-www-form-urlencoded")) {
      try {
        const cloned = c.req.raw.clone();
        const params = new URLSearchParams(await cloned.text());
        const bodyToken = params.get("access_token")?.trim();
        if (bodyToken) return bodyToken;
      } catch {
        return null;
      }
    }
  }

  return null;
}

export function requireBearerToken(
  requiredScopes: string[],
  mode: "all" | "any" = "all",
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const plaintext = await extractBearerToken(c);
    if (!plaintext) {
      return c.json(
        { error: "unauthorized", error_description: "Missing Bearer access token" },
        401,
      );
    }

    const tokenRepo = getAppRepos(c).tokens;
    const record = await tokenRepo.findActiveByPlaintext(plaintext);
    if (!record?.siteId) {
      return c.json(
        { error: "unauthorized", error_description: "Invalid or revoked access token" },
        401,
      );
    }

    if (!hasRequiredScopes(record.scopes, requiredScopes, mode)) {
      return insufficientScopeResponse(c, requiredScopes);
    }

    c.set("authToken", { ...record, siteId: record.siteId });
    await tokenRepo.touchLastUsed(record.id);
    return next();
  };
}
