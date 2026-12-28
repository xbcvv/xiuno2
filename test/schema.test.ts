import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, EXPECTED_TABLES, listTables, readSchemaSql, readSchemaVersion, migrateSchema, assertSchemaVersion, createDb } from '../src/db.js';

describe('schema.sql', () => {
  it('执行两次不报错（幂等）', () => {
    const db = openDatabase({ path: ':memory:' });
    const sql = readSchemaSql();

    expect(() => db.exec(sql)).not.toThrow();
    expect(() => db.exec(sql)).not.toThrow();

    db.close();
  });

  it('表清单齐全（16 张业务表）', () => {
    const db = openDatabase({ path: ':memory:' });
    db.exec(readSchemaSql());

    const tables = listTables(db);
    expect(tables.sort()).toEqual([...EXPECTED_TABLES].sort());
    expect(tables.length).toBe(16);

    db.close();
  });

  it('migrateSchema 写入 schema_meta.version=1，且可重复执行', () => {
    const db = openDatabase({ path: ':memory:' });
    migrateSchema(db);
    expect(readSchemaVersion(db)).toBe(1);
    expect(() => migrateSchema(db)).not.toThrow();
    expect(readSchemaVersion(db)).toBe(1);
    expect(assertSchemaVersion(db)).toBe(1);
    db.close();
  });

  it('attaches 使用 create_date（实测列名，不是 dateline）', () => {
    const db = openDatabase({ path: ':memory:' });
    migrateSchema(db);

    const columns = (db.prepare('PRAGMA table_info(attaches)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(columns).toContain('create_date');
    expect(columns).not.toContain('dateline');

    db.close();
  });

  it('版本不符时给出明确错误', () => {
    const db = openDatabase({ path: ':memory:' });
    migrateSchema(db);
    db.prepare("UPDATE schema_meta SET value = '99' WHERE key = 'version'").run();

    expect(() => assertSchemaVersion(db)).toThrow(/schema 版本不符：库内 99，代码期望 1/);

    db.close();
  });

  it('未初始化时给出明确错误', () => {
    const db = openDatabase({ path: ':memory:' });
    expect(() => assertSchemaVersion(db)).toThrow(/尚未初始化 schema/);
    db.close();
  });

  it('createDb 遇到版本不符的库时直接报错，不静默覆盖版本', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xiuno2-schema-'));
    const dbPath = join(dir, 'xiuno2.db');
    try {
      const first = openDatabase({ path: dbPath });
      migrateSchema(first);
      first.prepare("UPDATE schema_meta SET value = '99' WHERE key = 'version'").run();
      first.close();

      expect(() => createDb({ path: dbPath })).toThrow(/schema 版本不符：库内 99，代码期望 1/);

      // 版本未被覆盖
      const check = openDatabase({ path: dbPath });
      expect(readSchemaVersion(check)).toBe(99);
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('关键索引存在', () => {
    const db = openDatabase({ path: ':memory:' });
    migrateSchema(db);
    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);

    expect(indexes).toContain('idx_threads_fid_last_date');
    expect(indexes).toContain('idx_threads_top_last_date');
    expect(indexes).toContain('idx_posts_tid_pid');
    expect(indexes).toContain('idx_attaches_pid');
    expect(indexes).toContain('idx_links_slot_group_sort');

    db.close();
  });
});
