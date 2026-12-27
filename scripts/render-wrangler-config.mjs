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

/**
 * Wrangler resolves `main`, `migrations_dir` and the container image relative to the config file, so
 * re-express them relative to the output directory when it differs from the base.
 */
function rebaseRelativePaths(baseConfig, baseDir, outDir) {
  if (baseDir === outDir) {
    return baseConfig;
  }
  const rebase = (value) =>
    path.relative(outDir, path.resolve(baseDir, value)).split(path.sep).join("/");
  const [firstDb = {}, ...otherDbs] = baseConfig.d1_databases ?? [];
  return {
    ...baseConfig,
    main: rebase(baseConfig.main ?? "src/index.ts"),
    containers: [{ image: rebase("container/Dockerfile") }],
    d1_databases: [
      { ...firstDb, migrations_dir: rebase(firstDb.migrations_dir ?? "migrations") },
      ...otherDbs,
    ],
  };
}

try {
  const { outPath, baseConfigPath } = parseArgs(process.argv.slice(2));
  const baseConfig = fs.existsSync(baseConfigPath)
    ? parseJsonc(fs.readFileSync(baseConfigPath, "utf8"))
    : {};
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  // Rebase against the logical directories: Wrangler resolves relative paths from where the config file appears.
  const outDir = path.dirname(outPath);
  const baseDir = path.dirname(baseConfigPath);
  const rendered = renderWranglerConfigJsonc(
    process.env,
    rebaseRelativePaths(baseConfig, baseDir, outDir),
  );
  fs.writeFileSync(outPath, rendered, { encoding: "utf8", mode: 0o600 });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
