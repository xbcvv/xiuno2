/**
 * 后台「版块管理」数据层。
 *
 * 字段来源对照旧站 `admin/view/htm/forum_update.htm`：
 * - `name` 名称、`brief` 简介、`announcement` 公告、`orderby` 排序；
 * - 旧站另有 `moduids`（版主）与 `accesson`（访问控制），本项目当前没有版主/版块级权限模型，
 *   故不收这两个字段，避免出现「填了不生效」的假配置；
 * - 本项目新增：`visible`（前台是否显示）。
 * - 版块顶部横幅（旧版在 forums.banner*）已迁到「轮播图」页统一管理（v1.0.14，`banners` 表）。
 * - 版块标签（旧站 `xn_tag` 插件）由 `src/tags.ts` 管理，后台版块弹窗里逐版块编辑。
 */

import type { AppDatabase } from '../db.js';
import { getForum, type ForumRow } from '../repo.js';

export interface ForumAdminRow extends ForumRow {
  /** 该版块主题数（删除前判断用） */
  threads: number;
  /** 该版块帖子总数（展示用） */
  posts: number;
  /** 该版块标签数（展示用） */
  tags: number;
}
export interface ForumInput {
  readonly fid?: number | undefined;
  readonly name: string;
  readonly brief: string;
  readonly announcement: string;
  readonly orderby: number;
  readonly visible: boolean;
  /** 版块图标（v1.0.19）：站内相对路径或 https 外链；空串 = 默认图标 */
  readonly icon?: string | undefined;
}

export type ForumResult = { ok: true; fid: number } | { ok: false; error: string };

/**
 * 版块图标地址白名单（v1.0.19）。
 *
 * 允许：站内相对路径（1.0.26 起上传落到 `/media/forum/...`；`/img/forum/...` 为迁移前的历史值）
 * 与 `http(s)://` 外链；其它（`javascript:`、`//evil`、`/\evil`、`data:` 等）一律视为非法，拒绝保存。
 */
export function normalizeForumIcon(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return '';
  if (value.length > 300) return null;
  if (/^https?:\/\/[^\s]+$/i.test(value)) return value;
  if (value.startsWith('/media/forum/')) return value;
  if (value.startsWith('/img/') && !value.startsWith('//') && !value.includes('\\')) return value;
  return null;
}

/** 列表（含隐藏版块）+ 主题/帖子/标签计数 */
export function listForumsAdmin(db: AppDatabase): ForumAdminRow[] {
  const rows = db
    .prepare(
      `SELECT f.fid, f.name, f.brief, f.announcement, f.orderby, f.create_date,
              f.visible, f.icon,
              (SELECT COUNT(*) FROM threads t WHERE t.fid = f.fid) AS threads,
              (SELECT COUNT(*) FROM posts p JOIN threads t2 ON t2.tid = p.tid WHERE t2.fid = f.fid) AS posts,
              (SELECT COUNT(*) FROM tags g WHERE g.fid = f.fid) AS tags
         FROM forums f
        ORDER BY f.orderby ASC, f.fid ASC`,
    )
    .all() as ForumAdminRow[];
  return rows;
}

function validate(input: ForumInput): string | undefined {
  const name = (input.name ?? '').trim();
  if (name === '') return '版块名称不能为空';
  if (name.length > 40) return '版块名称最多 40 个字';
  if ((input.brief ?? '').trim().length > 255) return '版块简介最多 255 个字';
  if ((input.announcement ?? '').trim().length > 2000) return '版块公告最多 2000 个字';
  if (!Number.isSafeInteger(input.orderby)) return '排序必须是整数';
  if (normalizeForumIcon(input.icon) === null) return '版块图标地址不合法（只支持上传的图片或 http(s) 外链）';
  return undefined;
}

/** 新增 / 修改版块 */
export function saveForum(db: AppDatabase, input: ForumInput): ForumResult {
  const error = validate(input);
  if (error !== undefined) return { ok: false, error };

  const name = input.name.trim();
  const brief = (input.brief ?? '').trim();
  const announcement = (input.announcement ?? '').trim();
  const visible = input.visible ? 1 : 0;
  // validate() 已确认合法，这里再取一次（避免把 undefined 拼进 SQL）
  const icon = normalizeForumIcon(input.icon) ?? '';

  if (input.fid === undefined) {
    const row = db.prepare('SELECT COALESCE(MAX(fid), 1) + 1 AS next FROM forums').get() as { next: number };
    const fid = Math.max(2, row.next);
    db.prepare(
      `INSERT INTO forums (fid, name, brief, announcement, orderby, create_date, visible, icon)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(fid, name, brief, announcement, input.orderby, Math.floor(Date.now() / 1000), visible, icon);
    return { ok: true, fid };
  }

  if (getForum(db, input.fid) === undefined) return { ok: false, error: '版块不存在' };
  db.prepare(
    `UPDATE forums
        SET name = ?, brief = ?, announcement = ?, orderby = ?, visible = ?, icon = ?
      WHERE fid = ?`,
  ).run(name, brief, announcement, input.orderby, visible, icon, input.fid);
  return { ok: true, fid: input.fid };
}

/**
 * 删除版块。
 *
 * 保守策略（比旧站严格）：只有「空版块」可删——有主题就不删，
 * 避免一次误点把整版主题与回复一起带走；首个版块（fid=1，实用收藏）永久保留。
 * 版块下若有标签，一并删除标签并解除与主题的关联（空版块本来也没主题）。
 */
export function deleteForum(db: AppDatabase, fid: number): { ok: true } | { ok: false; error: string } {
  const forum = getForum(db, fid);
  if (forum === undefined) return { ok: false, error: '版块不存在' };
  if (fid === 1) return { ok: false, error: '首页默认版块不能删除' };

  const count = db.prepare('SELECT COUNT(*) AS n FROM threads WHERE fid = ?').get(fid) as { n: number };
  if (count.n > 0) {
    return { ok: false, error: `该版块还有 ${count.n} 个主题，请先移走或删除主题后再删除版块` };
  }
  db.transaction(() => {
    db.prepare('DELETE FROM thread_tags WHERE tagid IN (SELECT tagid FROM tags WHERE fid = ?)').run(fid);
    db.prepare('DELETE FROM tags WHERE fid = ?').run(fid);
    db.prepare("DELETE FROM banners WHERE kind = 'forum' AND fid = ?").run(fid);
    db.prepare('DELETE FROM forums WHERE fid = ?').run(fid);
  })();
  return { ok: true };
}
