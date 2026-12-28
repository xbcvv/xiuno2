/**
 * schema 建表与版本校验。
 *
 * `schema.sql` 与构建产物同级（源码运行时在 `src/`，编译后在 `dist/`），
 * 因此不需要硬编码任何绝对路径。
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION } from '../config.js';
import type { AppDatabase } from './open.js';

/** schema.sql 位置：与本模块所在目录同级 */
export function schemaPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql');
}

/** schema.sql 候选位置（容器 / 本地构建 / 源码运行三种布局） */
export function schemaCandidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const out: string[] = [];
  // 从当前目录逐级向上找：源码运行时在 src/，构建后在 dist/src 或 dist
  let current = here;
  for (let depth = 0; depth < 5; depth += 1) {
    out.push(join(current, 'schema.sql'));
    out.push(join(current, 'src', 'schema.sql'));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return out;
}

/** 表清单（与 schema.sql 一致，测试会交叉校验） */
export const EXPECTED_TABLES = [
  'schema_meta',
  'users',
  'groups',
  'forums',
  'threads',
  'posts',
  'attaches',
  'tags',
  'tag_cates',
  'thread_tags',
  'friendlinks',
  'link_groups',
  'links',
  'settings',
  'carousels',
  'banners',
] as const;

let schemaSqlCache: string | undefined;

/** 读取 schema.sql 文本（进程内缓存）；找不到时抛错并列出已尝试路径 */
export function readSchemaSql(): string {
  if (schemaSqlCache !== undefined) return schemaSqlCache;
  const candidates = schemaCandidates();
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      schemaSqlCache = readFileSync(candidate, 'utf8');
      return schemaSqlCache;
    }
  }
  throw new Error(`找不到 schema.sql，已尝试：${candidates.join(' , ')}`);
}

/**
 * 执行 schema.sql（幂等）并写入 `schema_meta.version`。
 *
 * 版本只在缺失时写入：若库内已有不同版本，保持原值不动，
 * 由 `assertSchemaVersion` 抛出明确错误（不做静默降级/覆盖）。
 */
export function migrateSchema(db: AppDatabase): void {
  db.exec(readSchemaSql());
  db.prepare('INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(
    'version',
    String(SCHEMA_VERSION),
  );
}

/** 读取库内 schema 版本；未初始化返回 undefined */
export function readSchemaVersion(db: AppDatabase): number | undefined {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_meta'")
    .get() as { name?: string } | undefined;
  if (table?.name === undefined) return undefined;

  const meta = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('version') as
    | { value?: string }
    | undefined;
  if (meta?.value === undefined) return undefined;

  const version = Number(meta.value);
  return Number.isFinite(version) ? version : undefined;
}

/**
 * 校验 schema 版本与代码一致。
 *
 * @throws 版本缺失或不符时抛出明确错误（含库内版本与期望版本）
 */
export function assertSchemaVersion(db: AppDatabase): number {
  const version = readSchemaVersion(db);
  if (version === undefined) {
    throw new Error(`数据库尚未初始化 schema：schema_meta.version 缺失（代码期望 ${SCHEMA_VERSION}）`);
  }
  if (version !== SCHEMA_VERSION) {
    throw new Error(
      `数据库 schema 版本不符：库内 ${version}，代码期望 ${SCHEMA_VERSION}。请使用对应版本的应用或迁移脚本重建数据库。`,
    );
  }
  return version;
}

/** 实际存在的业务表清单（排除 SQLite 内部表） */
export function listTables(db: AppDatabase): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}
