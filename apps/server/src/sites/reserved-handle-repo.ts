export interface ReservedHandleRepository {
  list(): Promise<string[]>;
  isReserved(handle: string): Promise<boolean>;
  /** Returns false when the handle is already reserved. */
  add(handle: string): Promise<boolean>;
  rename(from: string, to: string): Promise<boolean>;
  remove(handle: string): Promise<boolean>;
}

export class D1ReservedHandleRepository implements ReservedHandleRepository {
  constructor(private readonly db: D1Database) {}

  async list(): Promise<string[]> {
    const { results } = await this.db
      .prepare("SELECT handle FROM reserved_handles ORDER BY handle ASC")
      .all<{ handle: string }>();
    return results.map((row) => row.handle);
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

  async rename(from: string, to: string): Promise<boolean> {
    const res = await this.db
      .prepare("UPDATE OR IGNORE reserved_handles SET handle = ? WHERE handle = ?")
      .bind(to, from)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  async remove(handle: string): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM reserved_handles WHERE handle = ?")
      .bind(handle)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }
}
