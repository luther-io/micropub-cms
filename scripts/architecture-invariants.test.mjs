import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const serverSrcDir = path.join(repoRoot, "apps", "server", "src");
const migrationsDir = path.join(repoRoot, "apps", "server", "migrations");

function listFiles(dir, predicate = () => true) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFiles(full, predicate));
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("Architecture & security invariants (mechanically enforced)", () => {
  it("keeps D1 migrations additive and backward-compatible (expand-and-contract)", () => {
    const files = listFiles(migrationsDir, (f) => f.endsWith(".sql")).sort();
    assert.ok(files.length > 0, "Expected at least one D1 migration");

    for (const file of files) {
      const rel = path.relative(repoRoot, file);
      const sql = stripSqlComments(fs.readFileSync(file, "utf8"));
      assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i, `${rel} must not DROP TABLE`);
      assert.doesNotMatch(sql, /\bDROP\s+COLUMN\b/i, `${rel} must not DROP COLUMN`);
      assert.doesNotMatch(sql, /\bRENAME\s+COLUMN\b/i, `${rel} must not RENAME COLUMN`);

      // ALTER TABLE ... ADD COLUMN ... NOT NULL must specify a DEFAULT so older Worker code stays valid.
      for (const match of sql.matchAll(/\bALTER\s+TABLE\b[^;]*\bADD\s+COLUMN\b[^;]*/gi)) {
        const stmt = match[0];
        if (/\bNOT\s+NULL\b/i.test(stmt)) {
          assert.match(
            stmt,
            /\bDEFAULT\b/i,
            `${rel} adds a NOT NULL column without DEFAULT: ${stmt}`,
          );
        }
      }
    }
  });

  it("forbids raw HTML injection outside static shell constants in components.tsx", () => {
    const srcFiles = listFiles(serverSrcDir, (f) => /\.(ts|tsx)$/.test(f));
    const allowedRawFile = path.join(serverSrcDir, "ui", "components.tsx");
    const allowedRawArgs = new Set([
      "BRAND_MARK_SVG",
      "FOUC_THEME_SCRIPT",
      "UI_STYLESHEET",
      "UI_RUNTIME_SCRIPT",
    ]);

    for (const file of srcFiles) {
      const rel = path.relative(repoRoot, file);
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(
        content,
        /\bdangerouslySetInnerHTML\b/,
        `${rel} must not use dangerouslySetInnerHTML`,
      );
      if (file === allowedRawFile) {
        const calls = [...content.matchAll(/\braw\(\s*([^)]+)\s*\)/g)];
        assert.ok(calls.length > 0, "Expected static shell raw() calls in components.tsx");
        for (const match of calls) {
          const arg = match[1].trim();
          assert.ok(
            allowedRawArgs.has(arg),
            `components.tsx passed unexpected argument to raw(): ${arg}`,
          );
        }
      } else {
        assert.doesNotMatch(
          content,
          /from\s+["']hono\/html["']/,
          `${rel} must not import raw() from hono/html`,
        );
        assert.doesNotMatch(content, /\braw\s*\(/, `${rel} must not call raw()`);
      }
    }
  });

  it("enforces toolchain, protocol, crypto, and destructive-dialog invariants", () => {
    const bannedPackages = [
      "eslint",
      "prettier",
      "tailwindcss",
      "prisma",
      "@prisma/client",
      "drizzle-orm",
      "typeorm",
      "sequelize",
    ];
    for (const pkgRel of ["package.json", "apps/server/package.json"]) {
      const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, pkgRel), "utf8"));
      const allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
        ...pkg.peerDependencies,
      };
      for (const banned of bannedPackages) {
        assert.equal(
          allDeps[banned],
          undefined,
          `${pkgRel} must not depend on banned package "${banned}"`,
        );
      }
    }

    const srcFiles = listFiles(serverSrcDir, (f) => /\.(ts|tsx)$/.test(f));
    for (const file of srcFiles) {
      const rel = path.relative(repoRoot, file);
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(
        content,
        /\bMath\.random\s*\(/,
        `${rel} must use Web Crypto instead of Math.random()`,
      );
      assert.doesNotMatch(
        content,
        /\.\s*(?:get|post|put|patch|delete|all)\s*\(\s*["'`]\/api\//,
        `${rel} must not add a proprietary /api/* endpoint; use Micropub`,
      );
      assert.doesNotMatch(
        content,
        /console\.\w+\([^)]*(?:SESSION_SECRET|GITHUB_CLIENT_SECRET|MAPSCO_API_KEY|plaintext|tokenHash)/,
        `${rel} must not log secrets or token credentials`,
      );
      assert.doesNotMatch(
        content,
        /\bredirect\s*:\s*["']error["']/,
        `${rel} must not use fetch redirect: "error" (unsupported in Cloudflare Workers; use "manual")`,
      );
    }

    // Destructive token revoke/delete and site delete actions must live behind ConfirmDialog.
    const adminPages = fs.readFileSync(path.join(serverSrcDir, "ui", "admin-pages.tsx"), "utf8");
    assert.match(adminPages, /<ConfirmDialog[\s\S]*?action=\{`\$\{sitePath\}delete\/`\}/);
    assert.match(
      adminPages,
      /<ConfirmDialog[\s\S]*?action=\{`\/admin\/tokens\/\$\{token\.id\}\/revoke`\}/,
    );
    assert.match(
      adminPages,
      /<ConfirmDialog[\s\S]*?action=\{`\/admin\/tokens\/\$\{token\.id\}\/delete`\}/,
    );
  });

  it("enforces zero hardcoded personal domains across source, wrangler, scripts, workflows, and collections", () => {
    const forbidden = [["luther", "io"].join("."), ["atestpage", "workers", "dev"].join(".")];
    const roots = [
      serverSrcDir,
      path.join(repoRoot, "scripts"),
      path.join(repoRoot, ".github", "workflows"),
      path.join(repoRoot, "collections"),
    ];
    const files = [
      path.join(repoRoot, "apps", "server", "wrangler.jsonc"),
      ...roots.flatMap((dir) =>
        listFiles(dir, (f) => /\.(ts|tsx|js|mjs|cjs|json|jsonc|yml|yaml|bru)$/.test(f)),
      ),
    ];

    for (const file of files) {
      if (file === fileURLToPath(import.meta.url)) continue;
      if (file.endsWith("scripts/cicd.test.mjs")) continue;
      const content = fs.readFileSync(file, "utf8").toLowerCase();
      for (const needle of forbidden) {
        assert.ok(
          !content.includes(needle),
          `Found personal identifier "${needle}" in ${path.relative(repoRoot, file)}`,
        );
      }
    }
  });

  it("keeps .env.example and deploy workflows in sync with runtime and Wrangler config schemas", () => {
    const envTs = fs.readFileSync(path.join(serverSrcDir, "env.ts"), "utf8");
    const envExample = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");
    const envKeys = [...envTs.matchAll(/^\s+([A-Z][A-Z0-9_]+):/gm)]
      .map((m) => m[1])
      .filter((k) => !["DB", "MEDIA", "MEDIA_ORIGINALS", "IMAGES", "BLUESKY"].includes(k));
    const localConfig = fs.readFileSync(path.join(serverSrcDir, "../wrangler.jsonc"), "utf8");
    assert.match(localConfig, /"binding":\s*"BLUESKY"/);
    const uniqueEnvKeys = [...new Set(envKeys)];
    assert.ok(uniqueEnvKeys.length >= 6);
    for (const key of uniqueEnvKeys) {
      assert.match(
        envExample,
        new RegExp(`^${key}=`, "m"),
        `.env.example is missing runtime env var ${key}`,
      );
    }

    const wranglerCfg = fs.readFileSync(
      path.join(repoRoot, "scripts", "wrangler-config.mjs"),
      "utf8",
    );
    const requiredWranglerVars = [...wranglerCfg.matchAll(/readTrimmed\(env,\s*"([A-Z0-9_]+)"\)/g)]
      .map((m) => m[1])
      .filter((k) => k !== "CUSTOM_DOMAIN" && k !== "ROUTES_JSON");
    for (const workflowFile of ["deploy-staging.yml", "deploy-production.yml"]) {
      const deployYml = fs.readFileSync(
        path.join(repoRoot, ".github", "workflows", workflowFile),
        "utf8",
      );
      for (const key of new Set(requiredWranglerVars)) {
        assert.match(
          deployYml,
          new RegExp(`\\b${key}:`),
          `.github/workflows/${workflowFile} is missing Wrangler render var ${key}`,
        );
      }
    }
  });
});
