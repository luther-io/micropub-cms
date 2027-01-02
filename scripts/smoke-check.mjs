#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const brunoDir = path.join(repoRoot, "collections", "bruno");

function parseNonNegativeInt(raw, flag) {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${flag} must be a non-negative integer (got ${raw})`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${flag} must be a non-negative integer (got ${raw})`);
  }
  return value;
}

function parseArgs(argv) {
  let url = process.env.SMOKE_BASE_URL || process.env.SERVER_BASE_URL || "http://localhost:8787";
  let siteHandle = process.env.SMOKE_SITE_HANDLE?.trim() ?? "";
  let retries = 0;
  let retryDelayMs = 3000;
  let timeoutMs = 60000;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "--url" && i + 1 < argv.length) {
      url = argv[++i];
      continue;
    }
    if (arg.startsWith("--url=")) {
      url = arg.slice("--url=".length);
      continue;
    }
    if (arg === "--site-handle" && argv[i + 1]) {
      siteHandle = argv[++i];
      continue;
    }
    if (arg === "--retries" && i + 1 < argv.length) {
      retries = parseNonNegativeInt(argv[++i], "--retries");
      continue;
    }
    if (arg.startsWith("--retries=")) {
      retries = parseNonNegativeInt(arg.slice("--retries=".length), "--retries");
      continue;
    }
    if (arg === "--retry-delay-ms" && i + 1 < argv.length) {
      retryDelayMs = parseNonNegativeInt(argv[++i], "--retry-delay-ms");
      continue;
    }
    if (arg.startsWith("--retry-delay-ms=")) {
      retryDelayMs = parseNonNegativeInt(arg.slice("--retry-delay-ms=".length), "--retry-delay-ms");
      continue;
    }
    if (arg === "--timeout-ms" && i + 1 < argv.length) {
      timeoutMs = parseNonNegativeInt(argv[++i], "--timeout-ms");
      continue;
    }
    if (arg.startsWith("--timeout-ms=")) {
      timeoutMs = parseNonNegativeInt(arg.slice("--timeout-ms=".length), "--timeout-ms");
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error(`Invalid smoke check URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Smoke check URL must use http:// or https://: ${url}`);
  }
  if (timeoutMs === 0) {
    throw new Error("--timeout-ms must be greater than 0");
  }
  if (siteHandle && !/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(siteHandle)) {
    throw new Error("Invalid smoke check Site handle");
  }

  return {
    baseUrl: parsed.toString().replace(/\/+$/, ""),
    siteHandle,
    retries,
    retryDelayMs,
    timeoutMs,
  };
}

function resolveBrunoBin() {
  const binName = process.platform === "win32" ? "bru.cmd" : "bru";
  const localBin = path.join(repoRoot, "node_modules", ".bin", binName);
  if (!fs.existsSync(localBin)) {
    throw new Error(`Could not find local Bruno CLI at ${localBin}. Run pnpm install first.`);
  }
  return localBin;
}

async function main() {
  const { baseUrl, siteHandle, retries, retryDelayMs, timeoutMs } = parseArgs(
    process.argv.slice(2),
  );
  const bruBin = resolveBrunoBin();
  const args = [
    "run",
    "--tags",
    siteHandle ? "smoke,site-smoke" : "smoke",
    "--env-var",
    `baseUrl=${baseUrl}`,
  ];
  if (siteHandle) args.push("--env-var", `siteHandle=${siteHandle}`);
  const revision = process.env.SMOKE_REVISION?.trim();
  if (revision) args.push("--env-var", `expectedRevision=${revision}`);
  const totalAttempts = retries + 1;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    const result = spawnSync(bruBin, args, {
      cwd: brunoDir,
      stdio: "inherit",
      // Bruno requests have no timeout of their own; bound the attempt so a hung
      // endpoint counts as a failure and the retry loop still runs.
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });

    const timedOut = result.error?.code === "ETIMEDOUT";
    if (result.error && !timedOut) {
      throw result.error;
    }
    if (timedOut) {
      console.error(
        `Smoke check attempt ${attempt}/${totalAttempts} timed out after ${timeoutMs}ms.`,
      );
    } else if (result.status === 0) {
      return;
    }

    if (attempt < totalAttempts) {
      console.error(
        `Smoke check attempt ${attempt}/${totalAttempts} failed; retrying in ${retryDelayMs}ms...`,
      );
      await sleep(retryDelayMs);
    } else {
      process.exitCode = result.status ?? 1;
      return;
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
