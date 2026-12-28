/**
 * 版块标签（旧站 `xn_tag` 插件的精简版，v1.0.14）。
 *
 * 与旧站插件的差别：
 * - 旧站按「标签分类 tag_cate」分组，一个版块可以有多组、每组最多选 1 个；
 *   本项目按用户要求简化为**每个版块一组标签**（`tags.fid`），**各版块标签互不相通**：
 *   版块页只展示本版块的标签，选标签只能在本版块里选。
 * - 标签挂在 `tags` 表（沿用存量表结构，新增 `fid/rank/visible/style` 列），
 *   `thread_tags` 仍是「主题 ↔ 标签」关联。
 * - 后台在「版块」页弹窗里逐版块维护标签（名称、排序、标签颜色、是否启用）。
 */

import type { AppDatabase } from './db.js';
import type { TagRow } from './repo.js';

/** 允许的标签颜色（Bootstrap 4 badge 主题色，与旧站 xn_tag 下拉选项一致） */
export const TAG_STYLES: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '默认（灰）' },
  { value: 'primary', label: '蓝色' },
  { value: 'success', label: '绿色' },
  { value: 'danger', label: '红色' },
  { value: 'warning', label: '橙色' },
  { value: 'info', label: '天蓝' },
  { value: 'dark', label: '黑色' },
  { value: 'secondary', label: '灰色' },
  { value: 'light', label: '亮色' },
];

const STYLE_SET = new Set(TAG_STYLES.map((item) => item.value).filter((v) => v !== ''));

/** 标签完整行（后台管理用） */
export interface TagAdminRow {
  tagid: number;
  name: string;
  fid: number;
  rank: number;
  visible: number;
  style: string;
  count: number;
}

/** 后台：某个版块的标签（含禁用项，按 rank 降序、tagid 升序） */
export function listTagsByForum(db: AppDatabase, fid: number): TagAdminRow[] {
  return db
    .prepare('SELECT tagid, name, fid, rank, visible, style, count FROM tags WHERE fid = ? ORDER BY rank DESC, tagid ASC')
    .all(fid) as TagAdminRow[];
}

/** 前台：某个版块启用的标签（按 rank 降序、tagid 升序；count 实时按 thread_tags 计） */
export function listVisibleTagsByForum(db: AppDatabase, fid: number): TagRow[] {
  return db
    .prepare(
      `SELECT g.tagid, g.name, g.style,
              (SELECT COUNT(*) FROM thread_tags tt JOIN threads t ON t.tid = tt.tid WHERE tt.tagid = g.tagid AND t.fid = g.fid) AS count
         FROM tags g
        WHERE g.fid = ? AND g.visible = 1
        ORDER BY g.rank DESC, g.tagid ASC`,
    )
    .all(fid) as TagRow[];
}

/** 版块 id → 启用标签（版块页筛选行、发帖页选标签共用；各版块互不相通） */
export function listVisibleTagsOfForum(db: AppDatabase, fid: number): TagRow[] {
  return listVisibleTagsByForum(db, fid);
}

/** 某标签的展示颜色（空串 = 默认） */
export function tagStyleOf(db: AppDatabase, tagid: number): string {
  const row = db.prepare('SELECT style FROM tags WHERE tagid = ?').get(tagid) as { style: string } | undefined;
  return row?.style ?? '';
}

/** 校验标签名 */
export function validateTagName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const name = (raw ?? '').trim();
  if (name === '') return { ok: false, error: '标签名不能为空' };
  if ([...name].length > 20) return { ok: false, error: '标签名最多 20 个字' };
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, error: '标签名不能包含控制字符' };
  return { ok: true, value: name };
}

export interface TagInput {
  readonly tagid?: number | undefined;
  readonly name: string;
  readonly rank: number;
  readonly style: string;
  readonly visible: boolean;
}

export type SaveTagResult = { ok: true; tagid: number } | { ok: false; error: string };

/**
 * 解析新增版块弹窗里暂存的待保存标签（JSON 数组）。
 *
 * 容错：非法 JSON / 非数组 → 空数组；逐项丢弃结构不对的条目，字段按 TagInput 归一化。
 */
export function parsePendingTags(raw: string): TagInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: TagInput[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec['name'] === 'string' ? rec['name'] : '';
    if (name.trim() === '') continue;
    const rankRaw = rec['rank'];
    const rank = typeof rankRaw === 'number' && Number.isSafeInteger(rankRaw) ? rankRaw : 0;
    const style = typeof rec['style'] === 'string' ? rec['style'] : '';
    const visible = rec['visible'] !== false;
    out.push({ name, rank, style, visible });
    if (out.length >= 50) break;
  }
  return out;
}

/** 在指定版块下新增 / 修改一个标签（同名标签不能在同一版块重复） */
export function saveTagForForum(db: AppDatabase, fid: number, input: TagInput): SaveTagResult {
  const forum = db.prepare('SELECT fid FROM forums WHERE fid = ?').get(fid) as { fid: number } | undefined;
  if (forum === undefined) return { ok: false, error: '版块不存在' };
  const name = validateTagName(input.name);
  if (!name.ok) return name;
  const style = STYLE_SET.has(input.style) ? input.style : '';
  const rank = Number.isSafeInteger(input.rank) ? input.rank : 0;
  const visible = input.visible ? 1 : 0;

  if (input.tagid === undefined) {
    const dup = db.prepare('SELECT tagid FROM tags WHERE fid = ? AND name = ?').get(fid, name.value) as
      | { tagid: number }
      | undefined;
    if (dup !== undefined) return { ok: false, error: `本版块已有同名标签「${name.value}」` };
    const info = db
      .prepare('INSERT INTO tags (name, fid, rank, visible, style, tag_cate, count) VALUES (?, ?, ?, ?, ?, 0, 0)')
      .run(name.value, fid, rank, visible, style);
    return { ok: true, tagid: Number(info.lastInsertRowid) };
  }

  const existing = db.prepare('SELECT tagid, fid FROM tags WHERE tagid = ?').get(input.tagid) as
    | { tagid: number; fid: number }
    | undefined;
  if (existing === undefined) return { ok: false, error: '标签不存在' };
  if (existing.fid !== fid && existing.fid !== 0) return { ok: false, error: '该标签不属于当前版块' };
  const dup = db.prepare('SELECT tagid FROM tags WHERE fid = ? AND name = ? AND tagid != ?').get(fid, name.value, input.tagid) as
    | { tagid: number }
    | undefined;
  if (dup !== undefined) return { ok: false, error: `本版块已有同名标签「${name.value}」` };
  db.prepare('UPDATE tags SET name = ?, fid = ?, rank = ?, visible = ?, style = ? WHERE tagid = ?').run(
    name.value,
    fid,
    rank,
    visible,
    style,
    input.tagid,
  );
  return { ok: true, tagid: input.tagid };
}

/** 删除标签（同时解除它与主题的关联） */
export function deleteTag(db: AppDatabase, tagid: number): void {
  db.prepare('DELETE FROM thread_tags WHERE tagid = ?').run(tagid);
  db.prepare('DELETE FROM tags WHERE tagid = ?').run(tagid);
}

/**
 * 解析发帖/编辑提交的标签 id 列表。
 *
 * 只保留「属于该版块 且 启用」的标签 id（防越权挂别的版块的标签）；
 * 去重、上限 4 个（与旧站 xn_tag 一致）。
 */
export function pickTagIdsForForum(db: AppDatabase, fid: number, raw: readonly string[]): number[] {
  const allowed = new Map<number, true>();
  for (const tag of listVisibleTagsByForum(db, fid)) allowed.set(tag.tagid, true);
  const out: number[] = [];
  for (const value of raw) {
    if (!/^\d+$/.test(value)) continue;
    const id = Number(value);
    if (!allowed.has(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= 4) break;
  }
  return out;
}

/** 设置主题的标签（先清后写，事务内完成；保持 count 字段不参与计数——实时统计） */
export function setThreadTags(db: AppDatabase, tid: number, tagids: readonly number[]): void {
  db.transaction(() => {
    db.prepare('DELETE FROM thread_tags WHERE tid = ?').run(tid);
    const stmt = db.prepare('INSERT OR IGNORE INTO thread_tags (tid, tagid) VALUES (?, ?)');
    for (const tagid of tagids) stmt.run(tid, tagid);
  })();
}
