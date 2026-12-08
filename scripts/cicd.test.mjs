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

describe("ISC-27: render-wrangler-config --out in another directory", () => {
  it("rebases main and migrations_dir so they still resolve to apps/server", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mpub-wrangler-out-"));
    const outPath = path.join(tmpDir, "wrangler.deploy.jsonc");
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
          },
        },
      );
      assert.equal(renderResult.status, 0, renderResult.stderr);

      const rendered = JSON.parse(fs.readFileSync(outPath, "utf8"));
      assert.equal(path.resolve(tmpDir, rendered.main), path.join(serverDir, "src", "index.ts"));
      assert.equal(
        path.resolve(tmpDir, rendered.d1_databases[0].migrations_dir),
        path.join(serverDir, "migrations"),
      );
      assert.ok(fs.existsSync(path.resolve(tmpDir, rendered.main)));
    } finally {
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

    // GitHub rejects configuration variables and secrets named GITHUB_*.
    assert.doesNotMatch(deployYml, /(?:vars|secrets)\.GITHUB_/);
    assert.match(deployYml, /GITHUB_CLIENT_ID: \$\{\{ vars\.OAUTH_CLIENT_ID \}\}/);

    // Deploy jobs require verify to succeed, tolerate skipped release-please on workflow_dispatch,
    // and check out only the verified immutable commit SHA from verify (never raw inputs.ref).
    assert.match(deployYml, /git merge-base --is-ancestor "\$TARGET_SHA" origin\/main/);
    assert.match(
      deployYml,
      /resolved_sha:\s*\$\{\{\s*steps\.resolve-ref\.outputs\.resolved_sha\s*\}\}/,
    );

    // Release PRs can trigger CI when RELEASE_PLEASE_TOKEN is set; forks fall back to the default token.
    assert.match(deployYml, /token: \$\{\{ secrets\.RELEASE_PLEASE_TOKEN \|\| github\.token \}\}/);

    // Manual deploys refuse commits that predate the deploy automation.
    assert.match(deployYml, /git cat-file -e "\$\{TARGET_SHA\}:\$\{required\}"/);

    // Push-triggered staging deploys skip themselves once main has moved on.
    assert.match(deployYml, /git ls-remote origin refs\/heads\/main/);
    const stagingBlock = deployYml.match(
      /\n  deploy-staging:\n([\s\S]*?)(?=\n  deploy-production:)/,
    )[1];
    for (const stepName of ["Apply remote D1 migrations (staging)", "Deploy Worker (staging)"]) {
      assert.ok(
        stagingBlock.includes(
          `- name: ${stepName}\n        if: \${{ steps.stale.outputs.stale != 'true' }}`,
        ),
        `Step "${stepName}" must be skipped for stale push runs`,
      );
    }

    for (const job of ["deploy-staging", "deploy-production"]) {
      const match = deployYml.match(
        new RegExp(`(?:^|\\n)  ${job}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:|$)`),
      );
      assert.ok(match, `Missing job ${job} in deploy.yml`);
      // Without a status-check function GitHub applies success() and skips the job
      // whenever release-please is skipped (every workflow_dispatch run).
      assert.match(
        match[1],
        /if: >-\n\s+\$\{\{\n\s+!cancelled\(\) &&/,
        `Job ${job} must use a status-check function so manual deploys are not skipped`,
      );
      assert.match(
        match[1],
        /timeout-minutes:\s*\d+/,
        `Job ${job} must bound its runtime so a hung deploy frees the concurrency group`,
      );
      assert.match(
        match[1],
        /needs\.verify\.result == 'success'/,
        `Job ${job} must require verify to succeed`,
      );
      assert.match(
        match[1],
        /needs\.release-please\.result != 'failure'/,
        `Job ${job} must abort if release-please fails`,
      );
      assert.match(
        match[1],
        /needs\.release-please\.result != 'cancelled'/,
        `Job ${job} must abort if release-please is cancelled`,
      );
      assert.match(
        match[1],
        /ref:\s*\$\{\{\s*needs\.verify\.outputs\.resolved_sha\s*\}\}/,
        `Job ${job} must check out only the validated resolved_sha`,
      );
      assert.doesNotMatch(
        match[1],
        /inputs\.ref/,
        `Job ${job} must not directly reference unvalidated inputs.ref`,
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
      path.join(repoRoot, ".agents", "skills", "bootstrap-environment", "SKILL.md"),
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

describe("ISC-34: bootstrap-environment skill and DEPLOY.md cleanup", () => {
  it("ships bootstrap-environment SKILL.md with env contract, secret guardrails, and Cloudflare rollback doc links", () => {
    const skillPath = path.join(repoRoot, ".agents", "skills", "bootstrap-environment", "SKILL.md");
    assert.ok(fs.existsSync(skillPath), "bootstrap-environment SKILL.md must exist");
    const skill = fs.readFileSync(skillPath, "utf8");

    for (const requiredToken of [
      "name: bootstrap-environment",
      "WORKER_NAME",
      "D1_DATABASE_NAME",
      "D1_DATABASE_ID",
      "R2_BUCKET_NAME",
      "SERVER_BASE_URL",
      "MEDIA_BASE_URL",
      "GITHUB_CLIENT_ID",
      "ALLOWED_GITHUB_USERS",
      "DEPLOY_ENABLED",
      "CLOUDFLARE_API_TOKEN",
      "SESSION_SECRET",
      "GITHUB_CLIENT_SECRET",
      "pnpm smoke:check",
      "wrangler rollback",
      "Time Travel",
    ]) {
      assert.ok(skill.includes(requiredToken), `SKILL.md missing required token: ${requiredToken}`);
    }

    assert.match(
      skill,
      /developers\.cloudflare\.com\/workers\/versions-and-deployments\/rollbacks\//,
    );
    assert.match(skill, /developers\.cloudflare\.com\/d1\/reference\/time-travel\//);
    assert.doesNotMatch(
      skill,
      /time-travel restore/,
      "Rollback runbook is deferred; link Cloudflare docs instead",
    );

    assert.match(skill, /never ask the user to paste secret/i);
    assert.match(skill, /Cloudflare-only/i);

    // Environments are created and restricted to main (pruning non-main policies) before storing
    // credentials; production configures its reviewer via valid JSON --input - (not broken reviewers[][]).
    assert.match(skill, /`OAUTH_CLIENT_ID`/);
    assert.match(skill, /deployment_branch_policy\[custom_branch_policies\]=true/);
    assert.match(skill, /deployment-branch-policies/);
    assert.match(
      skill,
      /--method DELETE "repos\/\{owner\}\/\{repo\}\/environments\/<env>\/deployment-branch-policies\//,
    );
    assert.match(skill, /--input -/);
    assert.doesNotMatch(skill, /reviewers\[\]\[/);
    assert.match(skill, /Workers Routes: Edit/);
    assert.match(skill, /DNS: Edit/);

    const envLockIdx = skill.indexOf("deployment_branch_policy[custom_branch_policies]=true");
    const pruneIdx = skill.indexOf("--method DELETE");
    const secretSetIdx = skill.indexOf("gh secret set CLOUDFLARE_API_TOKEN --env <env>");
    assert.ok(envLockIdx !== -1 && pruneIdx !== -1 && secretSetIdx !== -1);
    assert.ok(
      envLockIdx < secretSetIdx && pruneIdx < secretSetIdx,
      "Environment creation and branch-policy pruning must precede storing CLOUDFLARE_API_TOKEN",
    );
  });

  it("removes temporary DEPLOY.md and wrangler.staging.example.jsonc and links the skill from README.md", () => {
    assert.equal(
      fs.existsSync(path.join(repoRoot, "DEPLOY.md")),
      false,
      "Temporary DEPLOY.md should be deleted",
    );
    assert.equal(
      fs.existsSync(path.join(repoRoot, "apps", "server", "wrangler.staging.example.jsonc")),
      false,
      "Temporary wrangler.staging.example.jsonc should be deleted",
    );

    const readme = readUtf8("README.md");
    assert.doesNotMatch(readme, /DEPLOY\.md/);
    assert.match(readme, /\.agents\/skills\/bootstrap-environment\/SKILL\.md/);
    assert.match(readme, /wrangler rollback/);
    assert.match(readme, /Time Travel/);
    assert.match(
      readme,
      /developers\.cloudflare\.com\/workers\/versions-and-deployments\/rollbacks\//,
    );
    assert.match(readme, /developers\.cloudflare\.com\/d1\/reference\/time-travel\//);
  });
});
