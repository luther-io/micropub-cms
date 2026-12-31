import { randomHex } from "../crypto";

export type UserRole = "super_admin" | "user";

export interface UserRecord {
  id: string;
  username: string;
  displayName: string | null;
  email: string | null;
  meUrl: string | null;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserWithIdentityInput {
  username: string;
  displayName?: string | null;
  email?: string | null;
  meUrl?: string | null;
  provider: string;
  providerUserId: string;
  providerUsername?: string | null;
}

/** Read-only row for the Super Admin's instance user list. */
export interface UserWithStats {
  id: string;
  username: string;
  role: UserRole;
  siteCount: number;
  createdAt: string;
  lastSignInAt: string | null;
}

export interface UserRepository {
  countUsers(): Promise<number>;
  getOrCreateProfileId(userId: string): Promise<string>;
  hasProfile(profileId: string): Promise<boolean>;
  findById(id: string): Promise<UserRecord | null>;
  findByIdentity(provider: string, providerUserId: string): Promise<UserRecord | null>;
  createUserWithIdentity(input: CreateUserWithIdentityInput): Promise<UserRecord>;
  createInitialUserWithIdentity(input: CreateUserWithIdentityInput): Promise<UserRecord | null>;
  /** Promotes the earliest user when the instance somehow has no Super Admin. */
  ensureSuperAdmin(): Promise<void>;
  listUsersWithStats(): Promise<UserWithStats[]>;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string | null;
  email: string | null;
  me_url: string | null;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

function mapUserRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    meUrl: row.me_url,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const USER_COLS = `id, username, display_name, email, me_url, role, created_at, updated_at`;

export class D1UserRepository implements UserRepository {
  constructor(private readonly db: D1Database) {}

  async getOrCreateProfileId(userId: string): Promise<string> {
    const current = await this.db
      .prepare("SELECT indieauth_profile_id FROM users WHERE id = ?")
      .bind(userId)
      .first<string>("indieauth_profile_id");
    if (current) return current;

    // Concurrent first exchanges must both return the same public identifier.
    const id = await this.db
      .prepare(
        `UPDATE users SET indieauth_profile_id = COALESCE(indieauth_profile_id, ?)
         WHERE id = ? RETURNING indieauth_profile_id`,
      )
      .bind(randomHex(16), userId)
      .first<string>("indieauth_profile_id");
    if (!id) throw new Error("Missing IndieAuth user");
    return id;
  }

  async hasProfile(profileId: string): Promise<boolean> {
    return Boolean(
      await this.db
        .prepare("SELECT 1 FROM users WHERE indieauth_profile_id = ?")
        .bind(profileId)
        .first(),
    );
  }

  async countUsers(): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS count FROM users")
      .first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async findById(id: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?`)
      .bind(id)
      .first<UserRow>();
    return row ? mapUserRow(row) : null;
  }

  async findByIdentity(provider: string, providerUserId: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.email, u.me_url, u.role, u.created_at, u.updated_at
         FROM users u
         INNER JOIN user_identities ui ON ui.user_id = u.id
         WHERE ui.provider = ? AND ui.provider_user_id = ?`,
      )
      .bind(provider, providerUserId)
      .first<UserRow>();
    return row ? mapUserRow(row) : null;
  }

  async createUserWithIdentity(input: CreateUserWithIdentityInput): Promise<UserRecord> {
    const now = new Date().toISOString();
    const userId = randomHex(12);
    const identityId = randomHex(12);

    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO users (id, username, display_name, email, me_url, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`,
        )
        .bind(
          userId,
          input.username,
          input.displayName ?? null,
          input.email ?? null,
          input.meUrl ?? null,
          now,
          now,
        ),
      this.db
        .prepare(
          `INSERT INTO user_identities (id, user_id, provider, provider_user_id, provider_username, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          identityId,
          userId,
          input.provider,
          input.providerUserId,
          input.providerUsername ?? input.username,
          now,
        ),
    ]);

    return {
      id: userId,
      username: input.username,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
      meUrl: input.meUrl ?? null,
      role: "user",
      createdAt: now,
      updatedAt: now,
    };
  }

  async createInitialUserWithIdentity(
    input: CreateUserWithIdentityInput,
  ): Promise<UserRecord | null> {
    const now = new Date().toISOString();
    const userId = randomHex(12);
    const identityId = randomHex(12);

    const [userInsert] = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO users (id, username, display_name, email, me_url, role, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, 'super_admin', ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM users)`,
        )
        .bind(
          userId,
          input.username,
          input.displayName ?? null,
          input.email ?? null,
          input.meUrl ?? null,
          now,
          now,
        ),
      this.db
        .prepare(
          `INSERT INTO user_identities (id, user_id, provider, provider_user_id, provider_username, created_at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
        )
        .bind(
          identityId,
          userId,
          input.provider,
          input.providerUserId,
          input.providerUsername ?? input.username,
          now,
          userId,
        ),
    ]);

    if ((userInsert?.meta.changes ?? 0) !== 1) {
      return null;
    }

    return {
      id: userId,
      username: input.username,
      displayName: input.displayName ?? null,
      email: input.email ?? null,
      meUrl: input.meUrl ?? null,
      role: "super_admin",
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Self-heals instances where a user was created without a Super Admin, for
   * example by an older Worker during a migration rollout. A no-op otherwise.
   */
  async ensureSuperAdmin(): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE users SET role = 'super_admin', updated_at = ?
         WHERE id = (SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1)
           AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'super_admin')`,
      )
      .bind(now)
      .run();
  }

  async listUsersWithStats(): Promise<UserWithStats[]> {
    const { results } = await this.db
      .prepare(
        `SELECT u.id, u.username, u.role, u.created_at,
                (SELECT COUNT(*) FROM sites s WHERE s.user_id = u.id) AS site_count,
                (SELECT MAX(se.created_at) FROM sessions se WHERE se.user_id = u.id) AS last_sign_in
         FROM users u
         ORDER BY u.created_at ASC, u.rowid ASC`,
      )
      .all<{
        id: string;
        username: string;
        role: UserRole;
        created_at: string;
        site_count: number;
        last_sign_in: string | null;
      }>();
    return results.map((row) => ({
      id: row.id,
      username: row.username,
      role: row.role,
      siteCount: Number(row.site_count),
      createdAt: row.created_at,
      lastSignInAt: row.last_sign_in,
    }));
  }
}
