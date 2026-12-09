import { randomHex } from "../crypto";
import { normalizeDeployWebhookUrl, normalizeHttpUrl, normalizeOptionalHttpUrl } from "../http-url";
import {
  deriveHandle,
  handleReservedError,
  handleRuleError,
  handleTakenError,
  siteIssuer,
} from "./handle";

export interface SiteRecord {
  id: string;
  userId: string;
  slug: string;
  name: string;
  siteUrl: string;
  mediaBaseUrl: string | null;
  deployWebhookUrl: string | null;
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
  name?: string;
  slug?: string;
  siteUrl?: string;
  mediaBaseUrl?: string | null;
  deployWebhookUrl?: string | null;
  isDefault?: boolean;
}

export interface SiteRepository {
  listByUser(userId: string): Promise<SiteRecord[]>;
  findById(id: string): Promise<SiteRecord | null>;
  findByIdForUser(id: string, userId: string): Promise<SiteRecord | null>;
  findByHandle(handle: string): Promise<SiteRecord | null>;
  findByUserAndUrl(userId: string, siteUrl: string): Promise<SiteRecord | null>;
  create(userId: string, input: CreateSiteInput, serverBaseUrl: string): Promise<SiteRecord>;
  update(id: string, userId: string, patch: UpdateSiteInput): Promise<SiteRecord | null>;
  setDefault(id: string, userId: string): Promise<SiteRecord | null>;
  delete(id: string, userId: string): Promise<boolean>;
}

interface SiteRow {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  site_url: string;
  media_base_url: string | null;
  deploy_webhook_url: string | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function mapSiteRow(row: SiteRow): SiteRecord {
  return {
    id: row.id,
    userId: row.user_id,
    slug: row.slug,
    name: row.name,
    siteUrl: row.site_url,
    mediaBaseUrl: row.media_base_url,
    deployWebhookUrl: row.deploy_webhook_url,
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

const SITE_COLS = `id, user_id, slug, name, site_url, media_base_url, deploy_webhook_url, is_default, created_at, updated_at`;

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

  private async isReserved(handle: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT handle FROM reserved_handles WHERE handle = ?")
      .bind(handle)
      .first();
    return row !== null;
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
    if (await this.isReserved(slug)) {
      throw new Error(handleReservedError(slug));
    }
    const taken = await this.db.prepare("SELECT id FROM sites WHERE slug = ?").bind(slug).first();
    if (taken) {
      throw new Error(handleTakenError(slug));
    }

    // Without a published URL, posts live under the Site's CMS sign-in address.
    const siteUrl = input.siteUrl?.trim()
      ? normalizeSiteUrl(input.siteUrl)
      : siteIssuer(serverBaseUrl, slug);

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
      // Two concurrent creates can both pass the pre-check; the global unique index
      // rejects the loser. Surface the same friendly error instead of a raw constraint.
      if (error instanceof Error && /sites\.slug/.test(error.message)) {
        throw new Error(handleTakenError(slug), { cause: error });
      }
      throw error;
    }

    return {
      id,
      userId,
      slug,
      name,
      siteUrl,
      mediaBaseUrl,
      deployWebhookUrl,
      isDefault: shouldBeDefault,
      createdAt: now,
      updatedAt: now,
    };
  }

  async update(id: string, userId: string, patch: UpdateSiteInput): Promise<SiteRecord | null> {
    const existing = await this.findByIdForUser(id, userId);
    if (!existing) return null;

    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!name) {
      throw new Error("Site name is required");
    }
    const siteUrl =
      patch.siteUrl !== undefined ? normalizeSiteUrl(patch.siteUrl) : existing.siteUrl;
    const mediaBaseUrl =
      patch.mediaBaseUrl !== undefined
        ? normalizeOptionalHttpUrl(patch.mediaBaseUrl, true)
        : existing.mediaBaseUrl;
    // An unchanged value is kept as stored, so a site saved before the HTTPS-only rule can still be edited.
    const deployWebhookUrl =
      patch.deployWebhookUrl === undefined ||
      (patch.deployWebhookUrl?.trim() || null) === existing.deployWebhookUrl
        ? existing.deployWebhookUrl
        : normalizeDeployWebhookUrl(patch.deployWebhookUrl);

    const requestedHandle = patch.slug !== undefined ? patch.slug.trim() : existing.slug;
    const renaming = requestedHandle !== existing.slug;
    if (renaming) {
      const ruleError = handleRuleError(requestedHandle);
      if (ruleError) {
        throw new Error(ruleError);
      }
      if (await this.isReserved(requestedHandle)) {
        throw new Error(handleReservedError(requestedHandle));
      }
      const taken = await this.db
        .prepare("SELECT id FROM sites WHERE slug = ? AND id != ?")
        .bind(requestedHandle, id)
        .first();
      if (taken) {
        throw new Error(handleTakenError(requestedHandle));
      }
    }

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];

    if (patch.isDefault === true) {
      statements.push(
        this.db
          .prepare("UPDATE sites SET is_default = 0, updated_at = ? WHERE user_id = ?")
          .bind(now, userId),
      );
      statements.push(
        this.db
          .prepare(
            `UPDATE sites
             SET name = ?, site_url = ?, media_base_url = ?, deploy_webhook_url = ?, slug = ?, is_default = 1, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(name, siteUrl, mediaBaseUrl, deployWebhookUrl, requestedHandle, now, id, userId),
      );
    } else {
      // Leave is_default untouched when patch.isDefault was not requested so an ordinary edit
      // cannot overwrite a concurrent setDefault() for another site.
      statements.push(
        this.db
          .prepare(
            `UPDATE sites
             SET name = ?, site_url = ?, media_base_url = ?, deploy_webhook_url = ?, slug = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`,
          )
          .bind(name, siteUrl, mediaBaseUrl, deployWebhookUrl, requestedHandle, now, id, userId),
      );
    }

    if (renaming) {
      // A released handle can be claimed by another Site, so credentials granted under the
      // old sign-in address must not survive the rename (see ADR 0003). Revoke every active
      // token and burn every unused authorization code in the same atomic batch.
      statements.push(
        this.db
          .prepare(
            "UPDATE access_tokens SET revoked_at = ? WHERE site_id = ? AND revoked_at IS NULL",
          )
          .bind(now, id),
      );
      statements.push(
        this.db
          .prepare("UPDATE auth_codes SET used_at = ? WHERE site_id = ? AND used_at IS NULL")
          .bind(now, id),
      );
    }

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (error instanceof Error && /sites\.slug/.test(error.message)) {
        throw new Error(handleTakenError(requestedHandle), { cause: error });
      }
      throw error;
    }
    return this.findByIdForUser(id, userId);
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
