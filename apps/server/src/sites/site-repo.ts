import { randomHex } from "../crypto";
import { normalizeDeployWebhookUrl, normalizeHttpUrl, normalizeOptionalHttpUrl } from "../http-url";
import {
  deriveHandle,
  handleReservedError,
  handleRuleError,
  handleTakenError,
  defaultSiteUrl,
} from "./handle";

export interface SiteRecord {
  id: string;
  userId: string;
  slug: string;
  authRevision: number;
  editRevision: number;
  name: string;
  siteUrl: string;
  mediaBaseUrl: string | null;
  deployWebhookUrl: string | null;
  locationLookup: boolean;
  crossposting: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSiteInput {
  name: string;
  /** Optional; defaults to the Site's CMS sign-in address base when omitted. */
  siteUrl?: string;
  slug?: string;
  mediaBaseUrl?: string | null;
  deployWebhookUrl?: string | null;
  isDefault?: boolean;
}

export interface UpdateSiteInput {
  locationLookup?: boolean;
  crossposting?: boolean;
  name?: string;
  slug?: string;
  siteUrl?: string;
  mediaBaseUrl?: string | null;
  deployWebhookUrl?: string | null;
  isDefault?: boolean;
}

interface SiteUpdateOptions {
  serverBaseUrl: string;
  expectedAuthRevision: number;
  expectedSiteUrl: string;
  expectedEditRevision?: number;
}

export class SiteEditConflictError extends Error {
  constructor() {
    super("Reload the Sites page and try again.");
  }
}

export interface SiteRepository {
  listByUser(userId: string): Promise<SiteRecord[]>;
  findById(id: string): Promise<SiteRecord | null>;
  findByIdForUser(id: string, userId: string): Promise<SiteRecord | null>;
  findByHandle(handle: string): Promise<SiteRecord | null>;
  findByUserAndUrl(userId: string, siteUrl: string): Promise<SiteRecord | null>;
  create(userId: string, input: CreateSiteInput, serverBaseUrl: string): Promise<SiteRecord>;
  update(
    id: string,
    userId: string,
    patch: UpdateSiteInput,
    options?: SiteUpdateOptions,
  ): Promise<SiteRecord | null>;
  setDefault(id: string, userId: string): Promise<SiteRecord | null>;
  delete(id: string, userId: string): Promise<boolean>;
}

interface SiteRow {
  id: string;
  user_id: string;
  slug: string;
  auth_revision: number;
  edit_revision: number;
  name: string;
  site_url: string;
  media_base_url: string | null;
  deploy_webhook_url: string | null;
  location_lookup: number;
  crossposting: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function mapSiteRow(row: SiteRow): SiteRecord {
  return {
    id: row.id,
    userId: row.user_id,
    slug: row.slug,
    authRevision: row.auth_revision,
    editRevision: row.edit_revision,
    name: row.name,
    siteUrl: row.site_url,
    mediaBaseUrl: row.media_base_url,
    deployWebhookUrl: row.deploy_webhook_url,
    locationLookup: row.location_lookup === 1,
    crossposting: row.crossposting === 1,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export { normalizeOptionalHttpUrl };

export function normalizeSiteUrl(raw: string): string {
  return normalizeHttpUrl(raw, {
    stripTrailingSlash: true,
    protocolError: "Site URL must use http:// or https://",
  });
}

function normalizePublishedSiteUrl(raw: string): string {
  const normalized = normalizeSiteUrl(raw);
  const { username, password } = new URL(normalized);
  if (username || password) {
    throw new Error("Remove the username and password from the Published Site URL.");
  }
  return normalized;
}

const SITE_COLS = `id, user_id, slug, auth_revision, edit_revision, name, site_url, media_base_url, deploy_webhook_url, location_lookup, crossposting, is_default, created_at, updated_at`;

function rethrowSiteWriteError(error: unknown, handle: string): never {
  if (error instanceof Error) {
    if (error.message.includes("site_handle_reserved")) {
      throw new Error(handleReservedError(handle), { cause: error });
    }
    if (error.message.includes("sites.slug")) {
      throw new Error(handleTakenError(handle), { cause: error });
    }
  }
  throw error;
}

export class D1SiteRepository implements SiteRepository {
  constructor(private readonly db: D1Database) {}

  async listByUser(userId: string): Promise<SiteRecord[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ${SITE_COLS} FROM sites WHERE user_id = ? ORDER BY is_default DESC, created_at ASC`,
      )
      .bind(userId)
      .all<SiteRow>();
    return results.map(mapSiteRow);
  }

  async findById(id: string): Promise<SiteRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${SITE_COLS} FROM sites WHERE id = ?`)
      .bind(id)
      .first<SiteRow>();
    return row ? mapSiteRow(row) : null;
  }

  async findByIdForUser(id: string, userId: string): Promise<SiteRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${SITE_COLS} FROM sites WHERE id = ? AND user_id = ?`)
      .bind(id, userId)
      .first<SiteRow>();
    return row ? mapSiteRow(row) : null;
  }

  async findByHandle(handle: string): Promise<SiteRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${SITE_COLS} FROM sites WHERE slug = ?`)
      .bind(handle)
      .first<SiteRow>();
    return row ? mapSiteRow(row) : null;
  }

  async findByUserAndUrl(userId: string, siteUrl: string): Promise<SiteRecord | null> {
    const normalized = normalizeSiteUrl(siteUrl);
    const row = await this.db
      .prepare(`SELECT ${SITE_COLS} FROM sites WHERE user_id = ? AND site_url = ?`)
      .bind(userId, normalized)
      .first<SiteRow>();
    return row ? mapSiteRow(row) : null;
  }

  async create(userId: string, input: CreateSiteInput, serverBaseUrl: string): Promise<SiteRecord> {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Site name is required");
    }
    const mediaBaseUrl = normalizeOptionalHttpUrl(input.mediaBaseUrl, true);
    const deployWebhookUrl = normalizeDeployWebhookUrl(input.deployWebhookUrl);
    const existing = await this.listByUser(userId);
    const shouldBeDefault = existing.length === 0 || Boolean(input.isDefault);

    const slug = input.slug?.trim() || deriveHandle(name);
    const ruleError = handleRuleError(slug);
    if (ruleError) {
      throw new Error(ruleError);
    }
    // Without a published URL, new Post URLs use the Site's Sign-in Address as their base.
    const siteUrl = input.siteUrl?.trim()
      ? normalizePublishedSiteUrl(input.siteUrl)
      : defaultSiteUrl(serverBaseUrl, slug);

    const id = randomHex(12);
    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];

    if (shouldBeDefault && existing.length > 0) {
      statements.push(
        this.db
          .prepare("UPDATE sites SET is_default = 0, updated_at = ? WHERE user_id = ?")
          .bind(now, userId),
      );
    }

    statements.push(
      this.db
        .prepare(
          `INSERT INTO sites (id, user_id, slug, name, site_url, media_base_url, deploy_webhook_url, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          userId,
          slug,
          name,
          siteUrl,
          mediaBaseUrl,
          deployWebhookUrl,
          shouldBeDefault ? 1 : 0,
          now,
          now,
        ),
    );

    try {
      await this.db.batch(statements);
    } catch (error) {
      rethrowSiteWriteError(error, slug);
    }

    return {
      id,
      userId,
      slug,
      authRevision: 0,
      editRevision: 0,
      locationLookup: false,
      crossposting: false,
      name,
      siteUrl,
      mediaBaseUrl,
      deployWebhookUrl,
      isDefault: shouldBeDefault,
      createdAt: now,
      updatedAt: now,
    };
  }

  async update(
    id: string,
    userId: string,
    patch: UpdateSiteInput,
    options?: SiteUpdateOptions,
  ): Promise<SiteRecord | null> {
    const existing = await this.findByIdForUser(id, userId);
    if (!existing) return null;
    const editRevision = options?.expectedEditRevision ?? null;
    if (editRevision !== null && existing.editRevision !== editRevision) {
      throw new SiteEditConflictError();
    }
    if (options && existing.authRevision !== options.expectedAuthRevision) {
      throw new Error("This Site's handle has changed. Reload the page and try again.");
    }
    const name = patch.name?.trim();
    if (name === "") {
      throw new Error("Site name is required");
    }
    const requestedHandle = patch.slug?.trim() ?? existing.slug;
    const renaming = requestedHandle !== existing.slug;
    if (renaming) {
      if (options && existing.siteUrl !== options.expectedSiteUrl) {
        throw new Error("The Published Site URL has changed. Reload the page and try again.");
      }
      const ruleError = handleRuleError(requestedHandle);
      if (ruleError) throw new Error(ruleError);
    }

    const previousDefault = options && defaultSiteUrl(options.serverBaseUrl, existing.slug);
    const resetSiteUrl = patch.siteUrl?.trim() === "";
    const submittedSiteUrl =
      patch.siteUrl === undefined || (options && resetSiteUrl)
        ? undefined
        : normalizePublishedSiteUrl(patch.siteUrl);
    const useDefault =
      options &&
      (resetSiteUrl ||
        (renaming &&
          existing.siteUrl === previousDefault &&
          (submittedSiteUrl === undefined || submittedSiteUrl === previousDefault)));
    const siteUrl = useDefault
      ? defaultSiteUrl(options.serverBaseUrl, requestedHandle)
      : submittedSiteUrl;

    // Keep an unchanged legacy webhook without revalidating it, and avoid writing
    // snapshots of fields omitted from a partial update.
    const deployWebhookUrl =
      patch.deployWebhookUrl === undefined ||
      (patch.deployWebhookUrl?.trim() || null) === existing.deployWebhookUrl
        ? undefined
        : normalizeDeployWebhookUrl(patch.deployWebhookUrl);
    const now = new Date().toISOString();
    const fields = {
      name,
      site_url: siteUrl,
      media_base_url:
        patch.mediaBaseUrl === undefined
          ? undefined
          : normalizeOptionalHttpUrl(patch.mediaBaseUrl, true),
      deploy_webhook_url: deployWebhookUrl,
      crossposting: patch.crossposting === undefined ? undefined : Number(patch.crossposting),
      location_lookup:
        patch.locationLookup === undefined ? undefined : Number(patch.locationLookup),
      slug: renaming ? requestedHandle : undefined,
      is_default: patch.isDefault === true ? 1 : undefined,
      updated_at: now,
    };
    const assignments = Object.entries(fields).filter(([, value]) => value !== undefined);
    // Renames and URL edits depend on the publishing base and handle read above.
    // A guarded default switch uses the same predicate for both statements.
    const identityDependent =
      patch.slug !== undefined || siteUrl !== undefined || editRevision !== null;
    const where = identityDependent
      ? "id = ? AND user_id = ? AND auth_revision = ? AND site_url = ? AND (? IS NULL OR edit_revision = ?)"
      : "id = ? AND user_id = ?";
    const match = identityDependent
      ? [id, userId, existing.authRevision, existing.siteUrl, editRevision, editRevision]
      : [id, userId];

    const statements: D1PreparedStatement[] = [];
    if (patch.isDefault === true) {
      statements.push(
        this.db
          .prepare(
            `UPDATE sites SET is_default = 0, updated_at = ?
             WHERE user_id = ? AND id <> ? AND is_default = 1
               AND EXISTS (SELECT 1 FROM sites WHERE ${where})`,
          )
          .bind(now, userId, id, ...match),
      );
    }
    statements.push(
      this.db
        .prepare(`UPDATE sites SET ${assignments.map(([field]) => `${field} = ?`).join(", ")}
                  WHERE ${where}`)
        .bind(...assignments.map(([, value]) => value), ...match),
    );

    let results;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      rethrowSiteWriteError(error, requestedHandle);
    }
    const current = await this.findByIdForUser(id, userId);
    if (!results.at(-1)?.meta.changes && current) {
      if (editRevision !== null) throw new SiteEditConflictError();
      throw new Error("This Site has changed. Reload the page and try again.");
    }
    return current;
  }

  async setDefault(id: string, userId: string): Promise<SiteRecord | null> {
    return this.update(id, userId, { isDefault: true });
  }

  async delete(id: string, userId: string): Promise<boolean> {
    const existing = await this.findByIdForUser(id, userId);
    if (!existing) return false;

    const now = new Date().toISOString();
    await this.db.batch([
      this.db.prepare("DELETE FROM posts WHERE site_id = ?").bind(id),
      this.db.prepare("DELETE FROM access_tokens WHERE site_id = ?").bind(id),
      this.db.prepare("DELETE FROM auth_codes WHERE site_id = ?").bind(id),
      this.db.prepare("DELETE FROM sites WHERE id = ? AND user_id = ?").bind(id, userId),
    ]);

    if (existing.isDefault) {
      const nextSite = await this.db
        .prepare("SELECT id FROM sites WHERE user_id = ? ORDER BY created_at ASC LIMIT 1")
        .bind(userId)
        .first<{ id: string }>();
      if (nextSite) {
        await this.db
          .prepare("UPDATE sites SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?")
          .bind(now, nextSite.id, userId)
          .run();
      }
    }

    return true;
  }
}
