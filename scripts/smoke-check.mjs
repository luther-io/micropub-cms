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

function parseArgs(argv) {
  let url = process.env.SMOKE_BASE_URL || process.env.SERVER_BASE_URL || "http://localhost:8787";
  let retries = 0;
  let retryDelayMs = 3000;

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
    if (arg === "--retries" && i + 1 < argv.length) {
      retries = Number.parseInt(argv[++i], 10);
      continue;
    }
    if (arg.startsWith("--retries=")) {
      retries = Number.parseInt(arg.slice("--retries=".length), 10);
      continue;
    }
    if (arg === "--retry-delay-ms" && i + 1 < argv.length) {
      retryDelayMs = Number.parseInt(argv[++i], 10);
      continue;
    }
    if (arg.startsWith("--retry-delay-ms=")) {
      retryDelayMs = Number.parseInt(arg.slice("--retry-delay-ms=".length), 10);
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
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`--retries must be a non-negative integer (got ${retries})`);
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
    throw new Error(`--retry-delay-ms must be a non-negative integer (got ${retryDelayMs})`);
  }

  return {
    baseUrl: parsed.toString().replace(/\/+$/, ""),
    retries,
    retryDelayMs,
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
  const { baseUrl, retries, retryDelayMs } = parseArgs(process.argv.slice(2));
  const bruBin = resolveBrunoBin();
  const totalAttempts = retries + 1;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    const result = spawnSync(
      bruBin,
      ["run", "--tags", "smoke", "--env-var", `baseUrl=${baseUrl}`],
      {
        cwd: brunoDir,
        stdio: "inherit",
      },
    );

    if (result.error) {
      throw result.error;
    }
    if (result.status === 0) {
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
