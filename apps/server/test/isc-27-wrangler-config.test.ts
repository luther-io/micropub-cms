import { describe, expect, it } from "vitest";
import {
  buildWranglerConfig,
  parseJsonc,
  renderWranglerConfigJsonc,
} from "../../../scripts/wrangler-config.mjs";

const VALID_ENV = {
  WORKER_NAME: "micropub-cms-staging",
  D1_DATABASE_NAME: "micropub-cms-staging",
  D1_DATABASE_ID: "11111111-2222-4333-8444-555555555555",
  R2_BUCKET_NAME: "micropub-cms-media-staging",
  R2_ORIGINALS_BUCKET_NAME: "micropub-cms-originals-staging",
  SERVER_BASE_URL: "https://cms-staging.example.com/",
  MEDIA_BASE_URL: "https://media-staging.example.com/",
  GITHUB_CLIENT_ID: "Iv23liExampleClientId",
  ALLOWED_GITHUB_USERS: " octocat , hubot ",
  SESSION_SECRET: "must-never-leak-into-wrangler-vars",
  GITHUB_CLIENT_SECRET: "must-never-leak-into-wrangler-vars",
};

describe("cicd/ISC-27: discrete Wrangler deployment config renderer", () => {
  it("accepts the workflow's slash-free v* tags and full manual commit SHAs", () => {
    const build = (revision: string) =>
      buildWranglerConfig({ ...VALID_ENV, CMS_REPOSITORY: "example/cms", CMS_REVISION: revision });
    for (const revision of ["v", "v1.2.3", "a".repeat(40)]) {
      expect(build(revision).vars.CMS_BUILD?.revision).toBe(revision);
    }
    for (const revision of ["v1/test", "main", "abc1234"]) {
      expect(() => build(revision)).toThrow(/CMS_REVISION/);
    }
  });

  it("cicd/ISC-40 marks staging explicitly and requires the deployed commit", () => {
    const revision = "a".repeat(40);
    const build = (CMS_ENVIRONMENT: string, CMS_REVISION = revision) =>
      buildWranglerConfig({
        ...VALID_ENV,
        CMS_REPOSITORY: "example/cms",
        CMS_REVISION,
        CMS_ENVIRONMENT,
      }).vars.CMS_BUILD;
    for (const environment of ["staging", "production"]) {
      expect(build(environment)).toEqual({ repository: "example/cms", revision, environment });
    }
    expect(() => build("staging", "v1.2.3")).toThrow(/CMS_REVISION/);
    expect(() => build("staging", "")).toThrow(/CMS_REVISION/);
    expect(() => build("stage")).toThrow(/CMS_ENVIRONMENT/);
  });

  it("configures the optional Builds consumer without rendering verification secrets", () => {
    const config = buildWranglerConfig({
      ...VALID_ENV,
      BUILDS_QUEUE: "site-builds",
      DEPLOYMENT_READ_TOKEN: "never-render",
      PAGES_WEBHOOK_SECRETS: "never-render",
    });
    expect(config.queues?.consumers).toMatchObject([{ queue: "site-builds" }]);
    expect(config.vars.BUILDS_QUEUE).toBe("site-builds");
    expect(JSON.stringify(config)).not.toContain("never-render");
    expect(() => buildWranglerConfig({ ...VALID_ENV, BUILDS_QUEUE: "bad/name" })).toThrow(
      /BUILDS_QUEUE/,
    );
  });

  it("video/ISC-1 adds the converter only when VIDEO_ENABLED is true", () => {
    const build = (VIDEO_ENABLED?: string) => buildWranglerConfig({ ...VALID_ENV, VIDEO_ENABLED });
    for (const off of [undefined, "", "false"]) {
      expect(build(off)).not.toHaveProperty("containers");
      expect(build(off)).not.toHaveProperty("durable_objects");
    }
    expect(build("true")).toMatchObject({
      containers: [{ class_name: "VideoContainer", image: "./container/Dockerfile" }],
      durable_objects: { bindings: [{ name: "VIDEO_CONVERTER", class_name: "VideoContainer" }] },
      migrations: [{ new_sqlite_classes: ["VideoContainer"] }],
    });
    expect(() => build("yes")).toThrow(/VIDEO_ENABLED/);
  });

  it("keeps the existing Cloudflare Workflow when the Worker is renamed", () => {
    const before = buildWranglerConfig(VALID_ENV);
    const renamed = { ...VALID_ENV, WORKER_NAME: "renamed-worker" };
    const after = buildWranglerConfig({
      ...renamed,
      CMS_WORKFLOW_NAME: before.workflows[0]!.name,
    });
    expect(after.name).toBe(renamed.WORKER_NAME);
    expect(after.workflows).toEqual(before.workflows);
    expect(after.d1_databases).toEqual(before.d1_databases);
    expect(after.r2_buckets).toEqual(before.r2_buckets);
    for (const CMS_WORKFLOW_NAME of ["bad/name", "x".repeat(65)]) {
      expect(() => buildWranglerConfig({ ...renamed, CMS_WORKFLOW_NAME })).toThrow(
        /CMS_WORKFLOW_NAME/,
      );
    }
  });

  it("reserves room for the Bluesky Workflow suffix", () => {
    expect(
      buildWranglerConfig({ ...VALID_ENV, WORKER_NAME: "a".repeat(56) }).workflows[0]?.name,
    ).toHaveLength(64);
    const long = (suffix: string) =>
      buildWranglerConfig({ ...VALID_ENV, WORKER_NAME: "a".repeat(62) + suffix }).workflows[0]!
        .name;
    expect(long("a")).toHaveLength(64);
    expect(long("b")).not.toBe(long("a"));
  });
  it("renders valid Wrangler JSONC inheriting base compatibility settings without runtime secrets", () => {
    const rendered = renderWranglerConfigJsonc(VALID_ENV, {
      main: "src/index.ts",
      compatibility_date: "2026-09-01",
      compatibility_flags: ["nodejs_compat"],
      d1_databases: [{ migrations_dir: "migrations" }],
    });

    const parsed = JSON.parse(rendered) as Record<string, unknown>;
    expect(parsed).toEqual({
      $schema: "node_modules/wrangler/config-schema.json",
      triggers: { crons: ["*/5 * * * *"] },
      workflows: [
        { name: "micropub-cms-staging-bluesky", binding: "BLUESKY", class_name: "BlueskyWorkflow" },
      ],
      name: "micropub-cms-staging",
      main: "src/index.ts",
      compatibility_date: "2026-09-01",
      compatibility_flags: ["nodejs_compat"],
      observability: { logs: { enabled: true, invocation_logs: false } },
      d1_databases: [
        {
          binding: "DB",
          database_name: "micropub-cms-staging",
          database_id: "11111111-2222-4333-8444-555555555555",
          migrations_dir: "migrations",
        },
      ],
      r2_buckets: [
        {
          binding: "MEDIA",
          bucket_name: "micropub-cms-media-staging",
        },
        {
          binding: "MEDIA_ORIGINALS",
          bucket_name: "micropub-cms-originals-staging",
        },
      ],
      images: {
        binding: "IMAGES",
      },
      vars: {
        SERVER_BASE_URL: "https://cms-staging.example.com",
        MEDIA_BASE_URL: "https://media-staging.example.com",
        GITHUB_CLIENT_ID: "Iv23liExampleClientId",
        ALLOWED_GITHUB_USERS: "octocat,hubot",
      },
    });
    expect(rendered).not.toContain("SESSION_SECRET");
    expect(rendered).not.toContain("GITHUB_CLIENT_SECRET");
    expect(rendered).not.toContain("must-never-leak");
  });

  it("supports CUSTOM_DOMAIN and ROUTES_JSON while rejecting conflicting routing options", () => {
    const withDomain = buildWranglerConfig({
      ...VALID_ENV,
      CUSTOM_DOMAIN: "cms.example.com",
    });
    expect(withDomain.routes).toEqual([{ pattern: "cms.example.com", custom_domain: true }]);

    const withRoutes = buildWranglerConfig({
      ...VALID_ENV,
      ROUTES_JSON: '[{"pattern":"cms.example.com/*","zone_name":"example.com"}]',
    });
    expect(withRoutes.routes).toEqual([{ pattern: "cms.example.com/*", zone_name: "example.com" }]);

    expect(() =>
      buildWranglerConfig({
        ...VALID_ENV,
        CUSTOM_DOMAIN: "cms.example.com",
        ROUTES_JSON: '[{"pattern":"cms.example.com","custom_domain":true}]',
      }),
    ).toThrow(/Set either CUSTOM_DOMAIN or ROUTES_JSON, not both/);
  });

  it("rejects ROUTES_JSON route objects that Wrangler would refuse", () => {
    for (const routesJson of [
      "[{}]",
      '[{"pattern":""}]',
      '[{"pattern":"cms.example.com/*","zone_name":42}]',
      '[{"pattern":"cms.example.com","custom_domain":"yes"}]',
    ]) {
      expect(() => buildWranglerConfig({ ...VALID_ENV, ROUTES_JSON: routesJson })).toThrow(
        /ROUTES_JSON routes need a non-empty string pattern/,
      );
    }
  });

  it("fails fast with clear messages when required fields are missing or malformed without echoing secret values", () => {
    const badSecretId = "not-a-uuid-super-secret-value";
    let caught: Error | null = null;
    try {
      buildWranglerConfig({
        WORKER_NAME: "INVALID_UPPER",
        D1_DATABASE_NAME: "",
        D1_DATABASE_ID: badSecretId,
        R2_BUCKET_NAME: "a",
        SERVER_BASE_URL: "ftp://cms.example.com",
        MEDIA_BASE_URL: "not-a-url",
        GITHUB_CLIENT_ID: "",
        ALLOWED_GITHUB_USERS: " , ",
      });
    } catch (error) {
      caught = error as Error;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = caught?.message ?? "";
    expect(message).toContain("WORKER_NAME");
    expect(message).toContain("D1_DATABASE_NAME");
    expect(message).toContain("D1_DATABASE_ID must be a valid UUID");
    expect(message).toContain("R2_BUCKET_NAME");
    expect(message).toContain("SERVER_BASE_URL");
    expect(message).toContain("MEDIA_BASE_URL");
    expect(message).toContain("GITHUB_CLIENT_ID");
    expect(message).toContain("ALLOWED_GITHUB_USERS");
    expect(message).not.toContain(badSecretId);
  });

  it("parses JSONC with comments, trailing commas, and URLs containing double slashes", () => {
    const sample = `{
      // line comment
      "vars": {
        "SERVER_BASE_URL": "https://cms.example.com", /* block comment */
      },
    }`;
    expect(parseJsonc(sample)).toEqual({
      vars: {
        SERVER_BASE_URL: "https://cms.example.com",
      },
    });
  });
});
