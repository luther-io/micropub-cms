#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseJsonc, renderWranglerConfigJsonc } from "./wrangler-config.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const defaultBaseConfigPath = path.join(repoRoot, "apps", "server", "wrangler.jsonc");
const defaultOutPath = path.join(repoRoot, "apps", "server", "wrangler.deploy.jsonc");

function parseArgs(argv) {
  let outPath = defaultOutPath;
  let baseConfigPath = defaultBaseConfigPath;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "--out" && i + 1 < argv.length) {
      outPath = path.resolve(process.cwd(), argv[++i]);
      continue;
    }
    if (arg.startsWith("--out=")) {
      outPath = path.resolve(process.cwd(), arg.slice("--out=".length));
      continue;
    }
    if (arg === "--base" && i + 1 < argv.length) {
      baseConfigPath = path.resolve(process.cwd(), argv[++i]);
      continue;
    }
    if (arg.startsWith("--base=")) {
      baseConfigPath = path.resolve(process.cwd(), arg.slice("--base=".length));
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return { outPath, baseConfigPath };
}

try {
  const { outPath, baseConfigPath } = parseArgs(process.argv.slice(2));
  const baseConfig = fs.existsSync(baseConfigPath)
    ? parseJsonc(fs.readFileSync(baseConfigPath, "utf8"))
    : {};
  const rendered = renderWranglerConfigJsonc(process.env, baseConfig);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, rendered, { encoding: "utf8", mode: 0o600 });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
