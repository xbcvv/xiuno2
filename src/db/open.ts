/**
 * 打开数据库并应用运行期 pragma。
 *
 * 本模块不硬编码路径：数据库位置由调用方传入（来自 `src/config.ts`）。
 */

import Database from 'better-sqlite3';
import type { Database as DatabaseType } from 'better-sqlite3';

export type AppDatabase = DatabaseType;

/** 内存库标记：better-sqlite3 用 ':memory:' 表示内存库 */
export function isMemoryDatabase(path: string): boolean {
  return path === ':memory:';
}

export interface OpenDbOptions {
  /** 数据库文件路径，或 ':memory:' */
  path: string;
  /** 是否启用 WAL（内存库必须关闭） */
  wal?: boolean;
}

/**
 * 打开数据库并设置 `journal_mode=WAL`（文件库）、`foreign_keys=ON`、`busy_timeout=5000`。
 */
export function openDatabase(options: OpenDbOptions): AppDatabase {
  const db = new Database(options.path);
  const wal = options.wal ?? !isMemoryDatabase(options.path);
  if (wal) {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}
