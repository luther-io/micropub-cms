import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const serverDir = path.join(repoRoot, "apps", "server");
const workflowsDir = path.join(repoRoot, ".github", "workflows");

function readUtf8(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function listFilesRecursive(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("ISC-27: render-wrangler-config CLI + wrangler deploy --dry-run", () => {
  it("renders a config that passes wrangler deploy --dry-run", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mpub-wrangler-test-"));
    const outPath = path.join(serverDir, `.wrangler-dry-run-${process.pid}.jsonc`);

    try {
      const renderResult = spawnSync(
        process.execPath,
        [path.join(repoRoot, "scripts", "render-wrangler-config.mjs"), "--out", outPath],
        {
          cwd: repoRoot,
          encoding: "utf8",
          env: {
            ...process.env,
            WORKER_NAME: "micropub-cms-ci-test",
            D1_DATABASE_NAME: "micropub-cms-ci-test",
            D1_DATABASE_ID: "11111111-2222-4333-8444-555555555555",
            R2_BUCKET_NAME: "micropub-cms-media-ci-test",
            SERVER_BASE_URL: "https://cms-ci.example.com",
            MEDIA_BASE_URL: "https://cms-ci.example.com/media-files",
            GITHUB_CLIENT_ID: "Iv23liExampleClientId",
            ALLOWED_GITHUB_USERS: "octocat",
            CUSTOM_DOMAIN: "cms-ci.example.com",
          },
        },
      );

      assert.equal(
        renderResult.status,
        0,
        `render-wrangler-config failed:\nstdout: ${renderResult.stdout}\nstderr: ${renderResult.stderr}`,
      );
      assert.ok(fs.existsSync(outPath), "Rendered config file should exist");

      const wranglerBin = path.join(
        serverDir,
        "node_modules",
        ".bin",
        process.platform === "win32" ? "wrangler.cmd" : "wrangler",
      );
      const dryRunResult = spawnSync(
        wranglerBin,
        ["deploy", "--dry-run", "-c", path.basename(outPath)],
        {
          cwd: serverDir,
          encoding: "utf8",
          env: {
            ...process.env,
            HOME: tmpDir,
            XDG_CONFIG_HOME: tmpDir,
            WRANGLER_SEND_METRICS: "false",
          },
        },
      );

      assert.equal(
        dryRunResult.status,
        0,
        `wrangler deploy --dry-run failed:\nstdout: ${dryRunResult.stdout}\nstderr: ${dryRunResult.stderr}`,
      );
    } finally {
      fs.rmSync(outPath, { force: true });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("ISC-32 & ISC-33: workflow fork safety, SHA pinning, and security boundaries", () => {
  it("pins every GitHub Action in .github/workflows to a 40-char commit SHA", () => {
    const workflowFiles = fs
      .readdirSync(workflowsDir)
      .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
    assert.ok(workflowFiles.length >= 2);

    const shaPinnedRe = /@[0-9a-f]{40}["']?(?:\s|$|#)/;
    for (const file of workflowFiles) {
      const content = fs.readFileSync(path.join(workflowsDir, file), "utf8");
      const usesLines = content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^(?:-\s*)?uses:\s*/.test(line));
      assert.ok(usesLines.length > 0, `${file} should declare at least one uses: step`);
      for (const line of usesLines) {
        assert.match(line, shaPinnedRe, `Unpinned action in ${file}: ${line}`);
      }
    }
  });

  it("enforces DEPLOY_ENABLED fork gating, least-privilege permissions, non-cancelling concurrency, and Cloudflare-only runtime secrets in deploy.yml", () => {
    const deployYml = readUtf8(".github/workflows/deploy.yml");

    // Top-level permissions default to contents: read.
    assert.match(deployYml, /^permissions:\n\s+contents:\s*read\b/m);

    // Only release-please gets write permissions.
    const writeMatches = deployYml.match(/:\s*write\b/g) ?? [];
    assert.equal(writeMatches.length, 2, "Expected write permissions only on release-please");
    assert.match(
      deployYml,
      /release-please:[\s\S]*?permissions:\n\s+contents:\s*write\n\s+pull-requests:\s*write/,
    );

    // Every job gates on DEPLOY_ENABLED == 'true'.
    for (const job of ["release-please", "verify", "deploy-staging", "deploy-production"]) {
      const jobBlockRe = new RegExp(`(?:^|\\n)  ${job}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:|$)`);
      const match = deployYml.match(jobBlockRe);
      assert.ok(match, `Missing job ${job} in deploy.yml`);
      assert.match(
        match[1],
        /vars\.DEPLOY_ENABLED == 'true'/,
        `Job ${job} must gate on vars.DEPLOY_ENABLED == 'true'`,
      );
    }

    // Separate staging and production environments with non-cancelling concurrency.
    assert.match(
      deployYml,
      /deploy-staging:[\s\S]*?environment:\n\s+name:\s*staging[\s\S]*?concurrency:\n\s+group:\s*deploy-staging\n\s+cancel-in-progress:\s*false/,
    );
    assert.match(
      deployYml,
      /deploy-production:[\s\S]*?environment:\n\s+name:\s*production[\s\S]*?concurrency:\n\s+group:\s*deploy-production\n\s+cancel-in-progress:\s*false/,
    );

    // Runtime app secrets never appear in GitHub Actions.
    assert.doesNotMatch(deployYml, /SESSION_SECRET/);
    assert.doesNotMatch(deployYml, /GITHUB_CLIENT_SECRET/);

    // Release PR merge skips staging and triggers production.
    assert.match(deployYml, /needs\.release-please\.outputs\.release_created != 'true'/);
    assert.match(deployYml, /needs\.release-please\.outputs\.release_created == 'true'/);
  });

  it("contains zero personal domains or staging hostnames in CI/CD workflows, scripts, release config, and ISA", () => {
    const forbidden = [["luther", "io"].join("."), ["atestpage", "workers", "dev"].join(".")];
    const filesToCheck = [
      ...listFilesRecursive(workflowsDir),
      ...listFilesRecursive(path.join(repoRoot, "scripts")),
      path.join(repoRoot, "release-please-config.json"),
      path.join(repoRoot, ".release-please-manifest.json"),
      path.join(repoRoot, "docs", "isa", "cicd-deployments.md"),
    ];

    for (const file of filesToCheck) {
      if (file === fileURLToPath(import.meta.url)) continue;
      const content = fs.readFileSync(file, "utf8").toLowerCase();
      for (const needle of forbidden) {
        assert.ok(
          !content.includes(needle),
          `Found forbidden personal identifier "${needle}" in ${path.relative(repoRoot, file)}`,
        );
      }
    }
  });
});
