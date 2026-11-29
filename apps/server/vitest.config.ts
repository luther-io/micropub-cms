import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(currentDir, "migrations");
const migrations = fs.existsSync(migrationsDir) ? await readD1Migrations(migrationsDir) : [];

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: "./wrangler.jsonc",
      },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          SERVER_BASE_URL: "http://localhost:8787",
          MEDIA_BASE_URL: "http://localhost:8787/media-files",
          GITHUB_CLIENT_ID: "local-dev-client-id",
          GITHUB_CLIENT_SECRET: "test-github-client-secret",
          ALLOWED_GITHUB_USERS: "owner,alice,bob",
          SESSION_SECRET: "test-session-secret-at-least-32-chars",
        },
      },
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
