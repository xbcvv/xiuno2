/**
 * 站点媒体目录迁移（1.0.26）：`<dataDir>/img/*`（运营图）→ `<mediaDir>/<kind>/<YYYYMM>/*`，
 * 并把 DB 里的 `/img/<运营子目录>/...` 改写为 `/media/...`。
 *
 * 背景：
 * - 1.0.25 及以前，图标墙图标、轮播、横幅、站点图、版块图都落在 `<dataDir>/img/`，对外 `/img/*`；
 * - 1.0.26 起全部归到 `mediaDir`（默认 `<dataDir>/media`），对外 `/media/*`，`/img/*` 不再直出。
 *
 * 迁移是**幂等**的：跑完把 mediaDir 下的标记文件写好后，后续启动直接跳过；
 * 搬运用「复制 + 校验存在」而不是只 rename，避免跨卷（挂载点在不同卷上）失败。
 *
 * 历史遗留的 `/img/NAS/...`、`/img/0-logo.png` 等旧站图片**不在覆盖范围**：
 * 它们属于迁移来的历史内容，需要用户单独决定如何放置（改到 mediaDir 或放弃）。
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { AppDatabase } from '../db.js';
import { MEDIA_URL_PREFIX, mediaUrl, rewriteLegacyMediaUrl } from '../storage.js';

/** 迁移标记文件（在 mediaDir 下） */
export const MEDIA_MIGRATION_MARKER = '.layout-v1.json';

/**
 * 需要从旧 `<dataDir>/img/<sub>` 搬到 `<mediaDir>/<kind>/<month>` 的子目录。
 *
 * 注意 `nestMonth`：`banner/` 与 `carousel/` 下的文件本身已按 YYYYMM 分目录
 * （`<dataDir>/img/banner/202612/x.png`），搬运时要**保留**那层月份目录，
 * 否则会变成 `<mediaDir>/banner/<month>/<原月份>/x.png` 两层月份。
 */
const LEGACY_SUBDIRS: ReadonlyArray<{
  legacy: string;
  kind: 'icon' | 'banner' | 'site' | 'forum';
  nestMonth: boolean;
}> = [
  { legacy: 'nav', kind: 'icon', nestMonth: false },
  { legacy: 'banner', kind: 'banner', nestMonth: true },
  { legacy: 'carousel', kind: 'banner', nestMonth: true },
  { legacy: 'site', kind: 'site', nestMonth: true },
  { legacy: 'forum', kind: 'forum', nestMonth: true },
];

/** 判断旧路径是否已经带 `YYYYMM` 月份段（只在 nestMonth 子目录下使用） */
function hasMonthSegment(srcDir: string): boolean {
  try {
    return readdirSync(srcDir, { withFileTypes: true }).some(
      (entry) => entry.isDirectory() && /^\d{6}$/.test(entry.name),
    );
  } catch {
    return false;
  }
}

/** `<kind>/<month>/` 拼上旧路径里已有的月份段（没有就只剩 kind/month） */
function monthAwareUrlPath(kind: string, withNestedMonth: string | undefined, month: string): string {
  return withNestedMonth === undefined ? `${kind}/${month}` : `${kind}/${month}/${withNestedMonth}`;
}

export interface MediaMigrationResult {
  readonly ran: boolean;
  readonly copied: number;
  readonly rewritten: number;
  readonly errors: readonly string[];
}

function nowMonth(now: Date): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** 递归复制目录（不跟随符号链接到目录外；遇到符号链接直接跳过并记录） */
function copyTree(from: string, to: string, errors: string[]): number {
  let count = 0;
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isSymbolicLink()) {
      errors.push(`跳过符号链接：${relative(from, src)}`);
      continue;
    }
    if (entry.isDirectory()) {
      mkdirSync(dest, { recursive: true });
      count += copyTree(src, dest, errors);
      continue;
    }
    if (!entry.isFile()) continue;
    mkdirSync(to, { recursive: true });
    if (!existsSync(dest)) copyFileSync(src, dest);
    count += 1;
  }
  return count;
}

/** 需要改写的 DB 列：[表, 列] */
const DB_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['links', 'icon'],
  ['carousels', 'image'],
  ['banners', 'image'],
  ['forums', 'icon'],
];

/**
 * 执行媒体目录迁移。
 *
 * @param options.now 便于测试固定月份目录
 */
export function migrateMediaLayout(
  db: AppDatabase,
  dataDir: string,
  mediaDir: string,
  options: { now?: Date; force?: boolean } = {},
): MediaMigrationResult {
  const marker = join(mediaDir, MEDIA_MIGRATION_MARKER);
  if (!options.force && existsSync(marker)) {
    return { ran: false, copied: 0, rewritten: 0, errors: [] };
  }

  const errors: string[] = [];
  let copied = 0;
  const month = nowMonth(options.now ?? new Date());
  /** 旧子目录 → 已复制的月份段（用于 URL 改写对齐磁盘） */
  const nestedMonths = new Map<string, string | undefined>();

  mkdirSync(mediaDir, { recursive: true });

  for (const { legacy, kind, nestMonth } of LEGACY_SUBDIRS) {
    const src = join(dataDir, 'img', legacy);
    if (!existsSync(src) || !statSync(src).isDirectory()) continue;
    // 旧 banner/carousel/site/forum 下的文件本来就按月份分目录，搬运时保留该层
    const keepMonthDir = nestMonth && hasMonthSegment(src);
    try {
      copied += copyTree(src, join(mediaDir, kind, month), errors);
      if (keepMonthDir) {
        // 月份目录在 copyTree 里被原样保留：<kind>/<month>/<YYYYMM>/...
        const monthDir = readdirSync(src, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^\d{6}$/.test(entry.name))
          .map((entry) => entry.name)
          .sort()
          .at(-1);
        nestedMonths.set(legacy, monthDir);
      }
    } catch (err) {
      errors.push(`复制 ${legacy} 失败：${(err as Error).message}`);
    }
  }

  // DB 改写：只改运营子目录前缀，其余 /img/* 历史路径保持原样
  let rewritten = 0;
  const update = (table: string, column: string): void => {
    const rows = db.prepare(`SELECT rowid AS rid, ${column} AS value FROM ${table}`).all() as Array<{
      rid: number;
      value: string | null;
    }>;
    for (const row of rows) {
      const value = row.value ?? '';
      const next = rewriteLegacyMediaUrl(value);
      if (next === value) continue;
      // 子目录名统一：/media/nav/x → /media/icon/<month>/x，carousel → banner
      const final = next.replace(/^\/media\/(nav|banner|carousel|site|forum)\//, (match) => {
        const legacyKind = match.slice('/media/'.length, -1);
        const targetKind =
          legacyKind === 'nav' ? 'icon' : legacyKind === 'carousel' ? 'banner' : legacyKind;
        const nested = nestedMonths.get(legacyKind);
        return `${MEDIA_URL_PREFIX}${monthAwareUrlPath(targetKind, nested, month)}/`;
      });
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`).run(final, row.rid);
      rewritten += 1;
    }
  };

  for (const [table, column] of DB_COLUMNS) {
    try {
      update(table, column);
    } catch (err) {
      errors.push(`改写 ${table}.${column} 失败：${(err as Error).message}`);
    }
  }

  writeFileSync(
    marker,
    JSON.stringify(
      { layout: 1, mediaUrlPrefix: mediaUrl(''), month, copied, rewritten, at: new Date().toISOString() },
      null,
      2,
    ),
  );

  return { ran: true, copied, rewritten, errors };
}

/* ------------------------- 1.0.28：历史图片整体搬迁 ------------------------- */

/** 历史图片迁移标记（在 mediaDir 下） */
export const LEGACY_IMG_MARKER = '.legacy-img-v1.json';

/** 历史图片对外 URL 前缀（`<mediaDir>/icon/legacy/` 的镜像路径） */
export const LEGACY_MEDIA_URL_PREFIX = '/media/icon/legacy/';

/**
 * 需要改写 `/img/` 前缀的 DB 列（帖子正文不在此列：里面出现的 `/img.php?...` 是文字说明，不是图片路径）。
 */
const LEGACY_REWRITE_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['links', 'icon'],
  ['forums', 'icon'],
  ['carousels', 'image'],
  ['banners', 'image'],
  ['users', 'avatar'],
  ['settings', 'value'],
];

export interface LegacyImgMigrationResult {
  readonly ran: boolean;
  readonly copied: number;
  readonly rewritten: number;
  readonly errors: readonly string[];
}

/**
 * 把旧 `<dataDir>/img/` 整棵复制到 `<mediaDir>/icon/legacy/`，并把 DB 里的 `/img/...`
 * 改写为 `/media/icon/legacy/...`。
 *
 * 这是 1.0.26 媒体目录迁移的第二步：1.0.26 只搬了 nav/banner/site/forum 四个运营子目录，
 * 图标墙的 `/img/NAS/*.png`、站点 logo `/img/0-logo.png`、默认头像等历史图仍在 img/ 下。
 * 本函数把剩余内容整体复制并改写引用，之后 img/ 才能安全删除。
 *
 * 幂等：写 `LEGACY_IMG_MARKER` 后不再重复；没有 img/ 目录时也直接写标记跳过。
 */
export function migrateLegacyImg(
  db: AppDatabase,
  dataDir: string,
  mediaDir: string,
): LegacyImgMigrationResult {
  const marker = join(mediaDir, LEGACY_IMG_MARKER);
  if (existsSync(marker)) {
    return { ran: false, copied: 0, rewritten: 0, errors: [] };
  }

  const errors: string[] = [];
  let copied = 0;
  const imgDir = join(dataDir, 'img');

  if (existsSync(imgDir) && statSync(imgDir).isDirectory()) {
    try {
      mkdirSync(join(mediaDir, 'icon', 'legacy'), { recursive: true });
      copied = copyTree(imgDir, join(mediaDir, 'icon', 'legacy'), errors);
    } catch (err) {
      errors.push(`复制 img/ 失败：${(err as Error).message}`);
    }
  }

  let rewritten = 0;
  for (const [table, column] of LEGACY_REWRITE_COLUMNS) {
    try {
      const rows = db.prepare(`SELECT rowid AS rid, ${column} AS value FROM ${table}`).all() as Array<{
        rid: number;
        value: string | null;
      }>;
      const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const row of rows) {
        const value = row.value ?? '';
        if (!value.includes('/img/')) continue;
        const next = value.split('/img/').join(LEGACY_MEDIA_URL_PREFIX);
        if (next === value) continue;
        update.run(next, row.rid);
        rewritten += 1;
      }
    } catch (err) {
      errors.push(`改写 ${table}.${column} 失败：${(err as Error).message}`);
    }
  }

  mkdirSync(mediaDir, { recursive: true });
  writeFileSync(
    marker,
    JSON.stringify(
      {
        layout: 1,
        from: '<dataDir>/img',
        to: '<mediaDir>/icon/legacy',
        urlPrefix: LEGACY_MEDIA_URL_PREFIX,
        copied,
        rewritten,
        at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  return { ran: true, copied, rewritten, errors };
}
