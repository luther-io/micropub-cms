import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Bindings } from "../src/env";
import { parseConfig } from "../src/env";
import appSource from "../src/app.ts?raw";
import envSource from "../src/env.ts?raw";
import indexSource from "../src/index.ts?raw";
import healthSource from "../src/routes/health.ts?raw";

describe("server/ISC-20: local Worker harness and config portability", () => {
  it("GET /health returns 200 ok with valid local Worker bindings", async () => {
    const app = createApp();
    const res = await app.fetch(
      new Request("http://localhost:8787/health"),
      env as unknown as Bindings,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET /health returns generic error without leaking configuration details", async () => {
    const app = createApp();
    const res = await app.fetch(new Request("http://localhost:8787/health"), {
      ...(env as unknown as Bindings),
      SESSION_SECRET: "short",
      GITHUB_CLIENT_ID: "",
      ALLOWED_GITHUB_USERS: "",
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { status: string; message: string };
    expect(body).toEqual({ status: "error", message: "Invalid configuration" });
    const text = JSON.stringify(body);
    expect(text).not.toContain("SESSION_SECRET");
    expect(text).not.toContain("GITHUB_CLIENT_ID");
    expect(text).not.toContain("ALLOWED_GITHUB_USERS");
  });

  it("parseConfig rejects missing secrets and invalid URLs cleanly", () => {
    expect(() =>
      parseConfig({
        SERVER_BASE_URL: "not-a-url",
        MEDIA_BASE_URL: "https://media.example.com",
        GITHUB_CLIENT_ID: "cid",
        GITHUB_CLIENT_SECRET: "csec",
        ALLOWED_GITHUB_USERS: "alice",
        SESSION_SECRET: "short",
      }),
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      parseConfig({
        SERVER_BASE_URL: "https://mpub.example.com",
        MEDIA_BASE_URL: "https://media.example.com",
        GITHUB_CLIENT_ID: "cid",
        GITHUB_CLIENT_SECRET: "csec",
        ALLOWED_GITHUB_USERS: " , ",
        SESSION_SECRET: "0123456789abcdef",
      }),
    ).toThrow(/ALLOWED_GITHUB_USERS/);

    const config = parseConfig({
      SERVER_BASE_URL: "https://mpub.example.com/",
      MEDIA_BASE_URL: "https://cdn.example.com/",
      GITHUB_CLIENT_ID: "cid",
      GITHUB_CLIENT_SECRET: "csec",
      ALLOWED_GITHUB_USERS: "Alice, bob ",
      SESSION_SECRET: "0123456789abcdef",
    });

    expect(config.serverBaseUrl).toBe("https://mpub.example.com");
    expect(config.mediaBaseUrl).toBe("https://cdn.example.com");
    expect(config.allowedGitHubUsers).toEqual(["alice", "bob"]);
    expect(config.isHttps).toBe(true);
  });

  it("contains zero hardcoded personal domains in server source", () => {
    const forbiddenDomain = ["luther", "io"].join(".");
    for (const src of [appSource, envSource, indexSource, healthSource]) {
      expect(src.toLowerCase()).not.toContain(forbiddenDomain);
    }
  });
});
