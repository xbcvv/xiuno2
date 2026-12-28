/**
 * 后台「链接管理 → 友链」数据层。
 *
 * 背景：旧站友链由 `xn_friendlink` 插件维护（设置页里是一行行 `名称|网址` 文本）；
 * 本项目把友链搬进「链接管理」页统一增删改，**设置中心不再承载友链内容**，
 * 前台页脚读取同一张 `friendlinks` 表，因此后台改完立即生效。
 */

import type { AppDatabase } from '../db.js';
import { normalizeBannerLink } from '../carousel.js';

export interface FriendLinkAdminRow {
  id: number;
  name: string;
  url: string;
  sort: number;
}

export interface FriendLinkInput {
  readonly id?: number | undefined;
  readonly name: string;
  readonly url: string;
  readonly sort: number;
}

export type FriendLinkResult = { ok: true; id: number } | { ok: false; error: string };

/** 列表（按 sort 升序、id 升序） */
export function listFriendLinksAdmin(db: AppDatabase): FriendLinkAdminRow[] {
  return db.prepare('SELECT id, name, url, sort FROM friendlinks ORDER BY sort ASC, id ASC').all() as FriendLinkAdminRow[];
}

/** 新增 / 修改一条友链 */
export function saveFriendLink(db: AppDatabase, input: FriendLinkInput): FriendLinkResult {
  const name = (input.name ?? '').trim();
  const url = (input.url ?? '').trim();
  if (name === '') return { ok: false, error: '友链名称不能为空' };
  if (name.length > 40) return { ok: false, error: '友链名称最多 40 个字' };
  if (url === '') return { ok: false, error: '友链地址不能为空' };
  if (normalizeBannerLink(url) === '') return { ok: false, error: '友链地址只支持站内路径（以 / 开头）或 http(s) 地址' };
  if (!Number.isSafeInteger(input.sort)) return { ok: false, error: '排序必须是整数' };

  if (input.id === undefined) {
    const info = db.prepare('INSERT INTO friendlinks (name, url, sort) VALUES (?, ?, ?)').run(name, url, input.sort);
    return { ok: true, id: Number(info.lastInsertRowid) };
  }

  const exists = db.prepare('SELECT id FROM friendlinks WHERE id = ?').get(input.id) as { id: number } | undefined;
  if (exists === undefined) return { ok: false, error: '友链不存在' };
  db.prepare('UPDATE friendlinks SET name = ?, url = ?, sort = ? WHERE id = ?').run(name, url, input.sort, input.id);
  return { ok: true, id: input.id };
}

/** 删除友链 */
export function deleteFriendLink(db: AppDatabase, id: number): void {
  db.prepare('DELETE FROM friendlinks WHERE id = ?').run(id);
}

/** 读取一条（编辑回填用） */
export function getFriendLink(db: AppDatabase, id: number): FriendLinkAdminRow | undefined {
  return db.prepare('SELECT id, name, url, sort FROM friendlinks WHERE id = ?').get(id) as
    | FriendLinkAdminRow
    | undefined;
}
