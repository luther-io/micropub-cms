import type { Context, MiddlewareHandler } from "hono";
import type { Bindings } from "../env";
import { D1TokenRepository, type AccessTokenRecord } from "./token-repo";

export interface AuthTokenVariables {
  authToken: AccessTokenRecord;
}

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

export function hasRequiredScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[],
  mode: "all" | "any",
): boolean {
  if (requiredScopes.length === 0) return true;
  const granted = new Set(grantedScopes);
  return mode === "any"
    ? requiredScopes.some((s) => granted.has(s))
    : requiredScopes.every((s) => granted.has(s));
}

export function requireBearerToken(
  requiredScopes: string[],
  mode: "all" | "any" = "all",
): MiddlewareHandler<{ Bindings: Bindings; Variables: AuthTokenVariables }> {
  return async (c, next) => {
    const plaintext = await extractBearerToken(c);
    if (!plaintext) {
      return c.json(
        { error: "unauthorized", error_description: "Missing Bearer access token" },
        401,
      );
    }

    const tokenRepo = new D1TokenRepository(c.env.DB);
    const record = await tokenRepo.findActiveByPlaintext(plaintext);
    if (!record) {
      return c.json(
        { error: "unauthorized", error_description: "Invalid or revoked access token" },
        401,
      );
    }

    if (!hasRequiredScopes(record.scopes, requiredScopes, mode)) {
      return c.json(
        {
          error: "insufficient_scope",
          error_description: `Missing required scope: ${requiredScopes.join(" ")}`,
          scope: requiredScopes.join(" "),
        },
        403,
      );
    }

    c.set("authToken", record);
    await tokenRepo.touchLastUsed(record.id);
    return next();
  };
}
