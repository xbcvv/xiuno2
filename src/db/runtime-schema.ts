/**
 * 运行期增量建表 / 补列（幂等）。
 *
 * 为什么需要：`src/schema.sql` 里的 `CREATE TABLE IF NOT EXISTS` 对**已存在**的表不生效，
 * 所以给存量库（既有的 1.0.x 数据库）新增列，只能靠 `ALTER TABLE ... ADD COLUMN`。
 *
 * 规矩：
 * - 只做「加表 / 加列 / 加索引」，从不删列、不改列类型、不搬数据；
 * - 每一步都是「先查再改」，跑第二遍无副作用；
 * - 新增的列必须同时写进 `schema.sql`（新库直接建好，老库走这里补齐），两边保持一致；
 * - 与 `admin/schema.ts` 的分工：那里放会话/限速这类运行期状态表，这里放**业务表**的增量列。
 */

import type { AppDatabase } from '../db.js';
import { migrateHomeBannerSetting } from '../banner.js';
import { normalizeImageUrl } from '../carousel.js';
import { readSetting, writeSetting } from '../settings.js';

/** 表 → 期望存在的列（缺就补） */
const EXPECTED_COLUMNS: ReadonlyArray<{
  readonly table: string;
  readonly column: string;
  readonly ddl: string;
}> = [
  // 版块页可见开关（v1.0.13）
  { table: 'forums', column: 'visible', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  // 版块图标（v1.0.19）：存 /img/forum/... 站内相对路径或 https 外链，空 = 用默认图标
  { table: 'forums', column: 'icon', ddl: "TEXT NOT NULL DEFAULT ''" },
  // 标题高亮是否加粗（v1.0.22，对齐旧站 huux_hlight 的 `hlight_sNw` 字重）
  { table: 'threads', column: 'hlight_bold', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  // 标签按版块隔离（v1.0.14）：fid=0 表示尚未归属，启动时见 backfillTagForums()
  { table: 'tags', column: 'fid', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'tags', column: 'rank', ddl: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'tags', column: 'visible', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'tags', column: 'style', ddl: "TEXT NOT NULL DEFAULT ''" },
];

/** 运行期新增的表（与 schema.sql 同文，幂等） */
const RUNTIME_TABLES_SQL = `
-- 首页轮播图（旧站 a8c5_carousel 的升级版：后台可增删，前台无图不显示）
CREATE TABLE IF NOT EXISTS carousels (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1,
  create_date INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_carousels_sort ON carousels (visible, sort DESC, id ASC);

-- 站点横幅（首页顶部 / 各版块顶部；旧站 ax_three_banner 升级版，v1.0.14 起从 forums 列迁到这里）
-- kind: 'home' 首页顶部 | 'forum' 版块顶部；fid 仅 kind='forum' 有意义
CREATE TABLE IF NOT EXISTS banners (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'home',
  fid         INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  height      INTEGER NOT NULL DEFAULT 0,
  sort        INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1,
  create_date INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_banners_kind ON banners (kind, fid, visible, sort DESC, id ASC);
`;

function tableColumns(db: AppDatabase, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

/**
 * 把旧库里 `tags.fid = 0` 的标签按引用主题归到对应版块。
 *
 * 规则：只被一个版块的帖子用到的标签 → 归该版块；被多个版块用到的保留 fid=0
 * （后台版块管理里仍可手动指定或删除）。每个人工改过的（fid != 0）不动。
 */
function backfillTagForums(db: AppDatabase): boolean {
  const hasFid = tableColumns(db, 'tags').has('fid');
  if (!hasFid) return false;
  const rows = db
    .prepare(
      `SELECT tt.tagid AS tagid, MIN(t.fid) AS fid, COUNT(DISTINCT t.fid) AS n
         FROM thread_tags tt
         JOIN threads t ON t.tid = tt.tid
         JOIN tags g ON g.tagid = tt.tagid
        WHERE g.fid = 0
        GROUP BY tt.tagid`,
    )
    .all() as Array<{ tagid: number; fid: number; n: number }>;
  let changed = false;
  for (const row of rows) {
    if (row.n !== 1) continue;
    db.prepare('UPDATE tags SET fid = ? WHERE tagid = ? AND fid = 0').run(row.fid, row.tagid);
    changed = true;
  }
  return changed;
}

/**
 * 把旧版本挂在 `forums.banner*` 上的版块横幅迁到 `banners` 表（v1.0.14 起统一管理）。
 *
 * `forums` 表的老列保留不动（删列有风险），只是不再读取；迁移只在 banners 里
 * 还没有同 fid 记录时做一次，避免每次启动重复插入。
 */
function migrateForumBanners(db: AppDatabase): boolean {
  const columns = tableColumns(db, 'forums');
  if (!columns.has('banner')) return false;
  const rows = db
    .prepare("SELECT fid, name, banner, banner_url, banner_h FROM forums WHERE banner != ''")
    .all() as Array<{ fid: number; name: string; banner: string; banner_url: string; banner_h: number }>;
  if (rows.length === 0) return false;
  let changed = false;
  for (const row of rows) {
    const exists = db.prepare("SELECT id FROM banners WHERE kind = 'forum' AND fid = ?").get(row.fid) as
      | { id: number }
      | undefined;
    if (exists !== undefined) continue;
    db.prepare(
      `INSERT INTO banners (kind, fid, title, image, url, height, sort, visible, create_date)
       VALUES ('forum', ?, ?, ?, ?, ?, 0, 1, ?)`,
    ).run(row.fid, row.name, row.banner, row.banner_url ?? '', row.banner_h ?? 0, Math.floor(Date.now() / 1000));
    changed = true;
  }
  return changed;
}

/**
 * 已下线的设置项（v1.0.17 用户指令：站点访问级别、用户注册、邮箱验证、找回密码、
 * URL 重写、CDN 加速、关闭会员注册这些开关没有实际作用，从设置注册表与库里一并删除）。
 */
const RETIRED_SETTING_KEYS: readonly string[] = [
  'site.runlevel',
  'site.runlevelReason',
  'site.userCreateOn',
  'site.userCreateEmailOn',
  'site.userResetpwOn',
  'site.urlRewriteOn',
  'site.cdnOn',
  'site.userCreateIo',
];

/** 从库里清掉已下线设置项的行（幂等） */
function removeRetiredSettings(db: AppDatabase): boolean {
  const placeholders = RETIRED_SETTING_KEYS.map(() => '?').join(',');
  const info = db.prepare(`DELETE FROM settings WHERE key IN (${placeholders})`).run(...RETIRED_SETTING_KEYS);
  return info.changes > 0;
}

/**
 * 旧站把站点图片直接写在「站点描述」里（如 `<img src="/img/0-logo.png" />`），
 * 新版描述按纯文本渲染，会把 HTML 原样转义显示。
 *
 * v1.0.17 起新增独立设置项 `site.image`：启动时把描述里的第一个 `<img src>` 迁到
 * `site.image`，描述里去掉该标签（其余文字保留）。只做一次，幂等。
 */
function migrateSiteDescriptionImage(db: AppDatabase): boolean {
  if (readSetting(db, 'site.image').trim() !== '') return false;
  const description = readSetting(db, 'site.description');
  if (!/<img\b/i.test(description)) return false;
  // 只认完整标签（必须有闭合的 `>`），未闭合的畸形 HTML 原样保留，不做半截迁移
  const match = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*\/?>/i.exec(description);
  if (match === null) return false;
  const src = normalizeImageUrl(match[1] ?? '');
  if (src === '') return false;
  writeSetting(db, 'site.image', src);
  // 只删被迁走的那一个标签，描述里其余内容（含其它 <img> 引用）原样保留
  writeSetting(db, 'site.description', description.replace(match[0], '').trim());
  return true;
}

/**
 * 补齐业务表结构与增量列（幂等，启动时调用）。
 *
 * @returns 本次实际执行的变更描述（便于启动日志；无变更返回空数组）
 */
export function ensureRuntimeSchema(db: AppDatabase): string[] {
  const changes: string[] = [];
  db.exec(RUNTIME_TABLES_SQL);

  for (const item of EXPECTED_COLUMNS) {
    const columns = tableColumns(db, item.table);
    // 表不存在（例如被裁掉的库）时跳过：建表由 schema.sql 负责
    if (columns.size === 0) continue;
    if (columns.has(item.column)) continue;
    db.exec(`ALTER TABLE ${item.table} ADD COLUMN ${item.column} ${item.ddl}`);
    changes.push(`${item.table}.${item.column}`);
  }

  if (backfillTagForums(db)) changes.push('tags.fid backfilled');
  if (migrateForumBanners(db)) changes.push('banners migrated from forums');
  // v1.0.13 把首页横幅写在 settings 的 banner.home.*；v1.0.14 收进 banners 表
  if (migrateHomeBannerSetting(db)) changes.push('banners migrated from settings');
  if (migrateSiteDescriptionImage(db)) changes.push('site.image migrated from site.description');
  if (removeRetiredSettings(db)) changes.push('retired settings removed');

  return changes;
}
