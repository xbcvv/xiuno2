/**
 * 数据库连接层对外入口。
 *
 * 职责划分：
 * - `open.ts` 只负责打开连接与 pragma；
 * - `schema.ts` 只负责建表与版本校验；
 * - 本文件提供进程级连接、启动引导与关闭。
 *
 * 测试应优先使用 `createApp({ db, dataDir })` + `openDatabase`，不要依赖全局连接。
 */

import type { Database as DatabaseType } from 'better-sqlite3';
import { assertSchemaVersion, migrateSchema, readSchemaVersion } from './db/schema.js';
import { openDatabase, type OpenDbOptions } from './db/open.js';

export type AppDatabase = DatabaseType;

export { openDatabase, isMemoryDatabase } from './db/open.js';
export type { OpenDbOptions } from './db/open.js';
export {
  assertSchemaVersion,
  EXPECTED_TABLES,
  listTables,
  migrateSchema,
  readSchemaSql,
  readSchemaVersion,
  schemaCandidates,
  schemaPath,
} from './db/schema.js';

export interface CreateDbOptions extends OpenDbOptions {
  /** 是否执行 schema.sql（默认 true） */
  migrate?: boolean;
}

/**
 * 打开数据库并（默认）建表 + 校验版本。
 *
 * @throws schema 版本不符时抛出明确错误
 */
export function createDb(options: CreateDbOptions): AppDatabase {
  const db = openDatabase({ path: options.path, ...(options.wal === undefined ? {} : { wal: options.wal }) });
  if (options.migrate !== false) {
    migrateSchema(db);
  }
  assertSchemaVersion(db);
  return db;
}

/** 进程级连接（server 使用） */
let cachedDb: AppDatabase | undefined;

/** 设置进程级连接 */
export function setDb(db: AppDatabase): void {
  cachedDb = db;
}

/** 获取进程级连接；未初始化时抛错 */
export function getDb(): AppDatabase {
  if (cachedDb === undefined) {
    throw new Error('数据库连接未初始化：请先调用 setDb(createDb({ path }))');
  }
  return cachedDb;
}

/** 当前是否已有进程级连接 */
export function hasDb(): boolean {
  return cachedDb !== undefined;
}

/** 关闭进程级连接（幂等） */
export function closeDb(): void {
  const db = cachedDb;
  cachedDb = undefined;
  if (db !== undefined && db.open) db.close();
}

/** 进程级连接访问器：每次取用时读取当前连接 */
export const db = new Proxy({} as AppDatabase, {
  get(_target, prop) {
    const conn: unknown = getDb();
    if (prop === 'then') return undefined;
    const value = Reflect.get(conn as object, prop, conn);
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(conn) : value;
  },
  has(_target, prop) {
    const conn: unknown = getDb();
    return Reflect.has(conn as object, prop);
  },
});
