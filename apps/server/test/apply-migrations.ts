import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATIONS?: Parameters<typeof applyD1Migrations>[1];
}

const testEnv = env as unknown as TestEnv;
if (testEnv.TEST_MIGRATIONS && testEnv.TEST_MIGRATIONS.length > 0) {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
}
