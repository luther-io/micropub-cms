import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";

const testEnv = env as unknown as Bindings;

describe("GET /openapi.json", () => {
  it("exposes a valid OpenAPI 3.0.3 schema with CORS, bearerAuth, and documented API paths", async () => {
    const app = createApp();
    const res = await app.fetch(new Request("http://localhost:8787/openapi.json"), testEnv);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const spec = (await res.json()) as {
      openapi: string;
      info: { title: string; version: string };
      servers: Array<{ url: string }>;
      components: { securitySchemes: { bearerAuth: { type: string; scheme: string } } };
      paths: Record<string, unknown>;
    };

    expect(spec.openapi).toBe("3.0.3");
    expect(spec.info.title).toBe("Micropub CMS API");
    expect(spec.servers[0]?.url).toBe("http://localhost:8787");
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });

    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        "/health",
        "/.well-known/oauth-authorization-server",
        "/sites/{handle}/.well-known/oauth-authorization-server",
        "/micropub",
        "/token",
        "/media",
      ]),
    );
  });
});
