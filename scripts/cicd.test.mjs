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

describe("cicd/ISC-27: render-wrangler-config CLI + wrangler deploy --dry-run", () => {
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
            CMS_REPOSITORY: "example/cms",
            CMS_REVISION: "v1.2.3",
            D1_DATABASE_NAME: "micropub-cms-ci-test",
            D1_DATABASE_ID: "11111111-2222-4333-8444-555555555555",
            R2_BUCKET_NAME: "micropub-cms-media-ci-test",
            R2_ORIGINALS_BUCKET_NAME: "micropub-cms-originals-ci-test",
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
      const config = JSON.parse(fs.readFileSync(outPath, "utf8"));
      assert.deepEqual(config.version_metadata, { binding: "CF_VERSION_METADATA" });
      assert.deepEqual(config.vars.CMS_BUILD, { repository: "example/cms", revision: "v1.2.3" });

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

describe("cicd/ISC-27: render-wrangler-config --out in another directory", () => {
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
            R2_ORIGINALS_BUCKET_NAME: "micropub-cms-originals-ci-test",
            SERVER_BASE_URL: "https://cms-ci.example.com",
            MEDIA_BASE_URL: "https://cms-ci.example.com/media-files",
            GITHUB_CLIENT_ID: "Iv23liExampleClientId",
            ALLOWED_GITHUB_USERS: "octocat",
            VIDEO_ENABLED: "true",
          },
        },
      );
      assert.equal(renderResult.status, 0, renderResult.stderr);
      const [{ image }] = JSON.parse(fs.readFileSync(outPath, "utf8")).containers;
      assert.equal(
        path.resolve(tmpDir, image),
        path.join(repoRoot, "apps", "server", "container", "Dockerfile"),
      );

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

describe("cicd/ISC-32 & cicd/ISC-33: workflow fork safety, SHA pinning, and security boundaries", () => {
  it("pins GitHub Actions by commit SHA and Docker actions by image digest", () => {
    const workflowFiles = fs
      .readdirSync(workflowsDir)
      .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
    assert.ok(workflowFiles.length >= 2);

    const shaPinnedRe = /@[0-9a-f]{40}["']?(?:\s|$|#)/;
    const digestPinnedRe = /@sha256:[0-9a-f]{64}["']?(?:\s|$|#)/;
    for (const file of workflowFiles) {
      const content = fs.readFileSync(path.join(workflowsDir, file), "utf8");
      const usesLines = content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^(?:-\s*)?uses:\s*/.test(line));
      assert.ok(usesLines.length > 0, `${file} should declare at least one uses: step`);
      for (const line of usesLines) {
        const pin = /uses:\s*["']?docker:\/\//.test(line) ? digestPinnedRe : shaPinnedRe;
        assert.match(line, pin, `Unpinned action in ${file}: ${line}`);
      }
    }
  });

  it("cicd/ISC-38 isolates privileged reviews from PR code and deployment credentials", () => {
    const review = readUtf8(".github/workflows/pr-agent.yml");
    assert.match(review, /github\.actor == vars\.PR_AGENT_USER/);
    assert.match(
      review,
      /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
    );
    assert.match(review, /github\.event\.comment\.body == '\/review'/);
    assert.match(review, /\.head\.repo\.full_name == env\.GITHUB_REPOSITORY/);
    assert.match(review, /steps\.manual\.outputs\.allowed == 'true'/);
    assert.match(review, /environment:\n      name: pr-review/);
    assert.deepEqual(review.match(/secrets\.\w+/g), ["secrets.CLAUDE_PR_AGENT_KEY"]);
    assert.match(review, /ANTHROPIC__KEY: \$\{\{ secrets\.CLAUDE_PR_AGENT_KEY \}\}/);
    assert.doesNotMatch(review, /WORKERS_AI_|OPENAI_KEY|API_BASE/);
    assert.doesNotMatch(review, /actions\/checkout|contents: write|write-all|git (clone|fetch)/);
    assert.match(review, /CONFIG__USE_REPO_SETTINGS_FILE: "false"/);
    assert.match(review, /CONFIG__FALLBACK_MODELS: "\[\]"/);
    assert.match(review, /PR_REVIEWER__INLINE_KEY_ISSUES: "false"/);
  });

  it("cicd/ISC-42 stages only successful Tests pushes to main, including release merges", () => {
    const ci = readUtf8(".github/workflows/ci.yml");
    const staging = readUtf8(".github/workflows/deploy-staging.yml");
    assert.match(ci, /^name: Tests\n\non:\n  push:\n    branches: \[main\]/);
    assert.doesNotMatch(ci, /secrets\.|environment:|release-please/);
    assert.match(
      staging,
      /^on:\n  workflow_run:\n    workflows: \[Tests\]\n    types: \[completed\]\n    branches: \[main\]\n\npermissions:/m,
    );
    const condition = staging.match(/    if: >-\n\s+\$\{\{([\s\S]*?)\}\}/)?.[1];
    assert.deepEqual(condition?.trim().split(/\s+&&\s+/), [
      "!cancelled()",
      "vars.DEPLOY_ENABLED == 'true'",
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.path == '.github/workflows/ci.yml'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
      "github.event.workflow_run.head_branch == 'main'",
      "github.event.workflow_run.head_sha == github.sha",
    ]);
    assert.match(staging, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
    assert.match(staging, /CMS_REVISION: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
    assert.match(staging, /SMOKE_REVISION: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
    assert.match(staging, /CMS_ENVIRONMENT: staging/);
    assert.match(staging, /CMS_WORKFLOW_NAME: \$\{\{ vars\.CMS_WORKFLOW_NAME \}\}/);
    assert.match(staging, /WORKER_NAME: \$\{\{ vars\.WORKER_NAME \}\}/);
    assert.match(staging, /SMOKE_BASE_URL: \$\{\{ vars\.SERVER_BASE_URL \}\}/);
    assert.match(staging, /SMOKE_SITE_HANDLE: \$\{\{ vars\.SMOKE_SITE_HANDLE \}\}/);
    assert.doesNotMatch(staging, /production|RELEASE_APP|continue-on-error|always\(\)/);
    assert.deepEqual([...new Set(staging.match(/secrets\.\w+/g))].sort(), [
      "secrets.CLOUDFLARE_ACCOUNT_ID",
      "secrets.CLOUDFLARE_API_TOKEN",
      "secrets.D1_DATABASE_ID",
    ]);
  });

  it("cicd/ISC-42 rejects stale queued jobs and reruns before checkout under the staging lock", () => {
    const staging = readUtf8(".github/workflows/deploy-staging.yml");
    assert.match(
      staging,
      /group: deploy-staging\n      cancel-in-progress: false\n      queue: max/,
    );
    const guard = staging.match(
      /shell: bash\n        run: \|\n([\s\S]*?)\n\n      - uses: actions\/checkout@/,
    )?.[1];
    assert.ok(guard);
    assert.match(
      guard,
      /gh api "repos\/\$GITHUB_REPOSITORY\/git\/ref\/heads\/main" --jq .object.sha/,
    );
    const tested = "a".repeat(40);
    for (const main of [tested, "b".repeat(40), ""]) {
      const result = spawnSync(
        "bash",
        ["-c", `gh() { test -n "$MAIN" && echo "$MAIN"; }\n${guard}`],
        {
          env: { GITHUB_REPOSITORY: "example/cms", GITHUB_SHA: tested, MAIN: main },
          encoding: "utf8",
        },
      );
      assert.equal(result.status, main === tested ? 0 : 1, result.stderr);
    }
    assert.match(
      staging,
      /pnpm wrangler:render[\s\S]*wrangler d1 migrations apply DB --remote -c wrangler\.deploy\.jsonc[\s\S]*wrangler deploy -c wrangler\.deploy\.jsonc[\s\S]*pnpm smoke:check -- --retries 3/,
    );
  });

  it("cicd/ISC-35 cicd/ISC-36 separates release and deployments with fork gating, least privilege, non-cancelling concurrency and Cloudflare-only runtime secrets", () => {
    assert.equal(fs.existsSync(path.join(workflowsDir, "deploy.yml")), false);
    const releaseYml = readUtf8(".github/workflows/release-please.yml");
    const productionYml = readUtf8(".github/workflows/deploy-production.yml");

    const workflowSpecs = [
      {
        file: "release-please.yml",
        content: releaseYml,
        jobs: ["release-please"],
      },
      {
        file: "deploy-staging.yml",
        content: readUtf8(".github/workflows/deploy-staging.yml"),
        jobs: ["deploy-staging"],
        deployJob: "deploy-staging",
        environment: "staging",
      },
      {
        file: "deploy-production.yml",
        content: productionYml,
        jobs: ["verify", "deploy-production"],
        deployJob: "deploy-production",
        environment: "production",
      },
    ];

    for (const { file, content, jobs, deployJob, environment } of workflowSpecs) {
      // Top-level permissions default to contents: read.
      assert.match(
        content,
        /^permissions:\n\s+contents:\s*read\b/m,
        `${file} permissions mismatch`,
      );
      assert.doesNotMatch(content, /:\s*write\b/, `${file} must not declare write permissions`);

      // Every job gates on DEPLOY_ENABLED == 'true'.
      for (const job of jobs) {
        const jobBlockRe = new RegExp(`(?:^|\\n)  ${job}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:|$)`);
        const match = content.match(jobBlockRe);
        assert.ok(match, `Missing job ${job} in ${file}`);
        assert.match(
          match[1],
          /vars\.DEPLOY_ENABLED == 'true'/,
          `Job ${job} in ${file} must gate on vars.DEPLOY_ENABLED == 'true'`,
        );
      }

      // GitHub rejects configuration variables and secrets named GITHUB_*.
      assert.doesNotMatch(content, /(?:vars|secrets)\.GITHUB_/, `${file} uses forbidden GITHUB_*`);
      assert.doesNotMatch(content, /SESSION_SECRET|GITHUB_CLIENT_SECRET/);
      if (!deployJob) continue;
      assert.match(content, /GITHUB_CLIENT_ID: \$\{\{ vars\.OAUTH_CLIENT_ID \}\}/);
      // Deploy jobs share the same status, timeout and serialization requirements.
      const deployMatch = content.match(
        new RegExp(`(?:^|\\n)  ${deployJob}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:|$)`),
      );
      assert.ok(deployMatch, `Missing job ${deployJob} in ${file}`);
      assert.match(
        deployMatch[1],
        /if: >-\n\s+\$\{\{\n\s+!cancelled\(\) &&/,
        `Job ${deployJob} in ${file} must use a status-check function`,
      );
      assert.match(
        deployMatch[1],
        /timeout-minutes:\s*\d+/,
        `Job ${deployJob} in ${file} must bound its runtime so a hung deploy frees the concurrency group`,
      );
      assert.match(
        deployMatch[1],
        new RegExp(
          `environment:\\n\\s+name:\\s*${environment}[\\s\\S]*?concurrency:\\n\\s+group:\\s*${deployJob}\\n\\s+cancel-in-progress:\\s*false`,
        ),
        `Job ${deployJob} in ${file} must use environment ${environment} and non-cancelling concurrency`,
      );
      if (environment !== "production") continue;
      assert.match(content, /CMS_ENVIRONMENT: production/);
      assert.match(
        content,
        /CMS_REVISION: \$\{\{ github\.event\.release\.tag_name \|\| needs\.verify\.outputs\.resolved_sha \}\}/,
      );
      assert.match(
        content,
        /SMOKE_REVISION: \$\{\{ github\.event\.release\.tag_name \|\| needs\.verify\.outputs\.resolved_sha \}\}/,
      );

      // Verify enforces origin/main ancestry, pre-automation guards, and immutable resolved_sha.
      assert.match(content, /git merge-base --is-ancestor "\$TARGET_SHA" origin\/main/);
      assert.match(
        content,
        /resolved_sha:\s*\$\{\{\s*steps\.resolve-ref\.outputs\.resolved_sha\s*\}\}/,
      );
      assert.match(content, /git cat-file -e "\$\{TARGET_SHA\}:\$\{required\}"/);
      assert.match(
        deployMatch[1],
        /needs\.verify\.result == 'success'/,
        `Job ${deployJob} in ${file} must require verify to succeed`,
      );
      assert.match(
        deployMatch[1],
        /ref:\s*\$\{\{\s*needs\.verify\.outputs\.resolved_sha\s*\}\}/,
        `Job ${deployJob} in ${file} must check out only the validated resolved_sha`,
      );
      assert.doesNotMatch(
        deployMatch[1],
        /inputs\.ref/,
        `Job ${deployJob} in ${file} must not directly reference unvalidated inputs.ref`,
      );
    }

    // Release Please publishes with the GitHub App token so release events trigger production.
    assert.match(releaseYml, /^on:\n  push:\n    branches: \[main\]/m);
    assert.match(releaseYml, /environment:\n      name: release\n      deployment: false/);
    assert.match(releaseYml, /client-id: \$\{\{ vars\.RELEASE_APP_CLIENT_ID \}\}/);
    assert.match(releaseYml, /private-key: \$\{\{ secrets\.RELEASE_APP_PRIVATE_KEY \}\}/);
    assert.match(releaseYml, /uses: googleapis\/release-please-action@/);
    assert.match(releaseYml, /token: \$\{\{ steps\.release-app\.outputs\.token \}\}/);
    assert.doesNotMatch(releaseYml, /wrangler|CLOUDFLARE_|deploy-staging|workflow_dispatch/);

    // Deploy newly published stable releases and prereleases promoted to stable.
    assert.match(productionYml, /^on:\n  release:\n    types: \[released\]/m);
    assert.match(
      productionYml,
      /!github\.event\.release\.draft && !github\.event\.release\.prerelease &&\s+startsWith\(github\.event\.release\.tag_name, 'v'\) &&\s+!contains\(github\.event\.release\.tag_name, '\/'\)/,
    );
    // Keep the case-sensitive environment policy in Bash and require a resolved commit to deploy.
    assert.match(
      productionYml,
      /\[\[ "\$EVENT_NAME" == "release" && \( "\$RELEASE_TAG" != v\* \|\| "\$RELEASE_TAG" == \*\/\* \) \]\]; then[\s\S]*?exit 0/,
    );
    assert.match(productionYml, /\[\[ "\$INPUT_REF" == v\* && "\$INPUT_REF" != \*\/\* \]\]/);
    assert.match(productionYml, /needs\.verify\.outputs\.resolved_sha != ''/);
    assert.match(
      productionYml,
      /TARGET_SHA="\$\(git rev-parse --verify "\$\{GITHUB_SHA\}\^\{commit\}"\)"/,
    );
    assert.doesNotMatch(productionYml, /refs\/tags\/\$\{RELEASE_TAG\}/);
  });

  it("contains zero personal domains or staging hostnames in CI/CD workflows, scripts, and release config", () => {
    const forbidden = [["luther", "io"].join("."), ["atestpage", "workers", "dev"].join(".")];
    const filesToCheck = [
      ...listFilesRecursive(workflowsDir),
      ...listFilesRecursive(path.join(repoRoot, "scripts")),
      path.join(repoRoot, "release-please-config.json"),
      path.join(repoRoot, ".release-please-manifest.json"),
    ].filter((file) => fs.existsSync(file));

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

describe("cicd/ISC-34: deployment docs and rollback links", () => {
  it("removes temporary DEPLOY.md and wrangler.staging.example.jsonc and links Cloudflare rollback docs from README.md", () => {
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
    assert.match(readme, /wrangler rollback/);
    assert.match(readme, /Time Travel/);
    assert.match(
      readme,
      /developers\.cloudflare\.com\/workers\/versions-and-deployments\/rollbacks\//,
    );
    assert.match(readme, /developers\.cloudflare\.com\/d1\/reference\/time-travel\//);
  });
});
