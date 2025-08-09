import { Injectable } from '@angular/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';

@Injectable({
  providedIn: 'root',
})
export class SqliteService {
  private sqlite: SQLiteConnection;
  private db: SQLiteDBConnection | null = null;
  private dbName = 'messaging.db';

  constructor() {
    this.sqlite = new SQLiteConnection(CapacitorSQLite);
  }

  async initDb(): Promise<void> {
    if (this.db) return;

    try {
      this.db = await this.sqlite.createConnection(
        this.dbName,
        false,             // encrypted
        'no-encryption',   // mode
        1,                 // version
        false              // readonly
      );
      await this.db.open();

      const createTable = `
        CREATE TABLE IF NOT EXISTS connected_subs (
          id TEXT PRIMARY KEY
        );
      `;

      await this.db.execute(createTable);
    } catch (err) {
      console.error('SQLite init error', err);
      throw err;
    }
  }

  async saveConnectedSub(subId: string): Promise<void> {
    if (!this.db) await this.initDb();
    const query = `INSERT OR REPLACE INTO connected_subs (id) VALUES (?);`;
    await this.db!.run(query, [subId]);
  }

  async removeConnectedSub(subId: string): Promise<void> {
    if (!this.db) await this.initDb();
    const query = `DELETE FROM connected_subs WHERE id = ?;`;
    await this.db!.run(query, [subId]);
  }

  async getConnectedSubs(): Promise<string[]> {
    if (!this.db) await this.initDb();
    const query = `SELECT id FROM connected_subs;`;
    const res = await this.db!.query(query);
    return res.values ? res.values.map(row => row.id) : [];
  }

  async clearConnectedSubs(): Promise<void> {
    if (!this.db) await this.initDb();
    const query = `DELETE FROM connected_subs;`;
    await this.db!.run(query);
  }
}
