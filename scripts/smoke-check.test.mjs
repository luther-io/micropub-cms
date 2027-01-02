import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const smokeScript = path.join(repoRoot, "scripts", "smoke-check.mjs");

async function withMockServer(overrides, fn) {
  let baseUrl = "";
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", baseUrl);
    const pathname = reqUrl.pathname;

    if (pathname === "/health") {
      if (overrides.health) {
        overrides.health(res);
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    if (pathname === "/" || (overrides.site && pathname === `/sites/${overrides.site}/`)) {
      const metadata = `${baseUrl}/.well-known/oauth-authorization-server`;
      const micropub = `${baseUrl}/micropub`;
      res.writeHead(200, {
        "Content-Type": "text/html",
        Link: overrides.missingLinks
          ? ""
          : `<${metadata}>; rel="indieauth-metadata", <${micropub}>; rel="micropub"`,
      });
      res.end(
        `<link rel="indieauth-metadata" href="${metadata}"><link rel="micropub" href="${micropub}">` +
          (overrides.revision
            ? `<footer class="site-footer"><span data-revision="${overrides.revision}"></span></footer>`
            : ""),
      );
      return;
    }

    if (
      pathname === "/.well-known/oauth-authorization-server" ||
      (overrides.site &&
        pathname === `/sites/${overrides.site}/.well-known/oauth-authorization-server`)
    ) {
      const issuer =
        overrides.siteIssuer && pathname.startsWith("/sites/")
          ? `${baseUrl}/sites/${overrides.site}`
          : baseUrl;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: overrides.trailingSlash ? `${issuer}/` : issuer,
          authorization_endpoint: `${baseUrl}/auth`,
          token_endpoint: `${baseUrl}/token`,
          code_challenge_methods_supported: ["S256"],
        }),
      );
      return;
    }

    if (pathname === "/openapi.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ openapi: "3.0.3", paths: { "/micropub": {} } }));
      return;
    }

    if (pathname === "/micropub") {
      if (overrides.micropub) {
        overrides.micropub(res);
        return;
      }
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function runSmokeCheck(args, timeoutMs = 20_000, revision = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [smokeScript, ...args], {
      cwd: repoRoot,
      env: { ...process.env, SMOKE_SITE_HANDLE: "", SMOKE_REVISION: revision },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(
        new Error(
          `smoke-check timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    }, timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

describe("cicd/ISC-28: Bruno smoke check CLI", () => {
  it("passes all 5 tagged smoke requests against a healthy server", async () => {
    await withMockServer({}, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", `${baseUrl}/`]);
      assert.equal(
        result.status,
        0,
        `Expected exit 0, got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
      );
      for (const expectedRequest of [
        "01-health-and-discovery/01-health-check",
        "01-health-and-discovery/02-root-discovery",
        "01-health-and-discovery/03-root-metadata",
        "01-health-and-discovery/04-openapi-spec",
        "02-auth-checks/01-unauthenticated-401",
      ]) {
        assert.match(result.stdout, new RegExp(expectedRequest));
      }
      assert.doesNotMatch(result.stdout, /FAIL/);
      assert.doesNotMatch(result.stdout, /05-site-discovery|06-site-metadata/);
    });
  });

  it("checks the exact deployment revision in the public footer when requested", async () => {
    const revision = "a".repeat(40);
    await withMockServer({ revision }, async (baseUrl) => {
      const args = ["--url", baseUrl];
      const current = await runSmokeCheck(args, 20_000, revision);
      assert.equal(current.status, 0, current.stdout + current.stderr);
      const stale = await runSmokeCheck(args, 20_000, `${revision.slice(0, 39)}b`);
      assert.notEqual(stale.status, 0);
      assert.match(stale.stdout + stale.stderr, /Public footer identifies/);
    });
    await withMockServer({}, async (baseUrl) => {
      const missing = await runSmokeCheck(["--url", baseUrl], 20_000, "v1.2.3");
      assert.notEqual(missing.status, 0);
    });
  });

  it("fails when root discovery headers are missing", async () => {
    await withMockServer({ missingLinks: true }, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", baseUrl]);
      assert.notEqual(result.status, 0);
    });
  });

  it("rejects a Site that still names a different issuer", async () => {
    await withMockServer({ site: "garden", siteIssuer: true }, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", baseUrl, "--site-handle", "garden"]);
      assert.notEqual(result.status, 0);
    });
  });

  it("fails non-zero when the configured Site is missing", async () => {
    await withMockServer({ site: "garden" }, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", baseUrl, "--site-handle", "missing"]);
      assert.notEqual(result.status, 0);
    });
  });

  it("verifies discovery and metadata for the configured Site", async () => {
    await withMockServer({ site: "garden" }, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", baseUrl, "--site-handle", "garden"]);
      assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
      assert.match(result.stdout, /05-site-discovery/);
      assert.match(result.stdout, /06-site-metadata/);
    });
  });

  it("rejects metadata with a trailing slash on its issuer", async () => {
    await withMockServer({ site: "garden", trailingSlash: true }, async (baseUrl) => {
      const result = await runSmokeCheck(["--url", baseUrl, "--site-handle", "garden"]);
      assert.notEqual(result.status, 0);
    });
  });

  it("rejects fractional, empty, and non-numeric option values before running Bruno", async () => {
    for (const args of [
      ["--retries=1.5"],
      ["--retries", "2x"],
      ["--retries", "9".repeat(400)],
      ["--retry-delay-ms=0.5"],
      ["--retry-delay-ms="],
      ["--timeout-ms=0"],
    ]) {
      const result = await runSmokeCheck(["--url", "http://127.0.0.1:9", ...args]);
      assert.equal(result.status, 1, `Expected exit 1 for ${args.join(" ")}`);
      assert.match(result.stderr, /must be (a non-negative integer|greater than 0)/);
      assert.doesNotMatch(result.stdout, /Requests/);
    }
  });

  it("times out a hung endpoint and still runs the retry", async () => {
    await withMockServer({ health() {} }, async (baseUrl) => {
      const result = await runSmokeCheck(
        ["--url", baseUrl, "--timeout-ms", "4000", "--retries", "1", "--retry-delay-ms", "0"],
        30_000,
      );
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /attempt 1\/2 timed out after 4000ms/);
      assert.match(result.stderr, /attempt 2\/2 timed out after 4000ms/);
    });
  });

  it("fails non-zero when unauthenticated /micropub does not return 401", async () => {
    await withMockServer(
      {
        micropub(res) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        },
      },
      async (baseUrl) => {
        const result = await runSmokeCheck(["--url", baseUrl]);
        assert.notEqual(result.status, 0);
      },
    );
  });
});
