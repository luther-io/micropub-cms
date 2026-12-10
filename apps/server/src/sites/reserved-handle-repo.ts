export interface ReservedHandle {
  handle: string;
  revision: string;
}

export interface ReservedHandleRepository {
  list(): Promise<ReservedHandle[]>;
  isReserved(handle: string): Promise<boolean>;
  /** Returns false when the handle is already reserved. */
  add(handle: string): Promise<boolean>;
  rename(from: string, to: string, revision: string): Promise<boolean>;
  remove(handle: string, revision: string): Promise<boolean>;
}

export class D1ReservedHandleRepository implements ReservedHandleRepository {
  constructor(private readonly db: D1Database) {}

  async list(): Promise<ReservedHandle[]> {
    const { results } = await this.db
      .prepare("SELECT handle, revision FROM reserved_handles ORDER BY handle ASC")
      .all<ReservedHandle>();
    return results;
  }

  async isReserved(handle: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT handle FROM reserved_handles WHERE handle = ?")
      .bind(handle)
      .first();
    return row !== null;
  }

  async add(handle: string): Promise<boolean> {
    const res = await this.db
      .prepare("INSERT OR IGNORE INTO reserved_handles (handle, created_at) VALUES (?, ?)")
      .bind(handle, new Date().toISOString())
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async rename(from: string, to: string, revision: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE OR IGNORE reserved_handles SET handle = ?, revision = lower(hex(randomblob(16)))
         WHERE handle = ? AND revision = ?`,
      )
      .bind(to, from, revision)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async remove(handle: string, revision: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM reserved_handles WHERE handle = ? AND revision = ?")
      .bind(handle, revision)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }
}
