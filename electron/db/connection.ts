/**
 * SQLite 接続（Electron 内蔵の node:sqlite を使用）
 */
import { DatabaseSync } from 'node:sqlite';
import { migrate } from './schema';

export type DB = DatabaseSync;

/** DBを開き、外部キー有効化・マイグレーションを行う */
export function openDatabase(filePath: string): DB {
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (filePath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

/** トランザクション実行（例外時ロールバック） */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** undefined を null に変換（node:sqlite は undefined をバインドできない） */
export function nn<T>(v: T | undefined): T | null {
  return v === undefined ? null : v;
}
