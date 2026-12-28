/**
 * 后台 `links` / `link_groups` 数据访问 + 图标上传。
 *
 * 约束（PR-003 / PR-004 / TASK 单 C-9）：
 * 1. `slot` 只允许 `header` / `home_panel`，两者数据互不影响；
 * 2. URL 一律经 `safeLinkUrl` 二次校验（`javascript:`、`data:`、协议相对、反斜杠变体全部拒绝）；
 * 3. 图标只收 png/jpg/webp/gif，按 magic bytes 判定，禁 SVG，≤2MB；
 *    落盘文件名 `sha256(前16).<ext>`，**不含任何用户输入**；落盘根为站点媒体目录
 *    （`<mediaDir>/icon/<YYYYMM>/`），对外 URL `/media/icon/...`；
 *    也允许手填 http(s) 外链图标，见 `isSafeIconPath`。
 */

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppDatabase } from '../db.js';
import type { LinkGroupRow, LinkRow } from '../repo.js';
import { mediaSubDir, mediaUrl } from '../storage.js';
import { safeLinkUrl } from '../views/utils.js';

/** 允许的 slot */
export const LINK_SLOTS = ['header', 'home_panel'] as const;
export type LinkSlot = (typeof LINK_SLOTS)[number];

export function isLinkSlot(value: string): value is LinkSlot {
  return (LINK_SLOTS as readonly string[]).includes(value);
}

/** 图标上传上限：2MB */
export const ICON_MAX_BYTES = 2 * 1024 * 1024;

/** 图标 HTTP 前缀（DB 存 `/media/icon/...`；旧数据 `/img/nav/...` 启动时改写） */
export const ICON_URL_PREFIX = '/media/icon/';

/** 链接行（后台列表用，含 create_date） */
export interface AdminLinkRow extends LinkRow {
  create_date: number;
}

/** 按 slot 读取链接（含不可见的，后台要能改） */
export function listLinks(db: AppDatabase, slot: LinkSlot): AdminLinkRow[] {
  return db
    .prepare(
      `SELECT id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date
         FROM links WHERE slot = ? ORDER BY sort DESC, id ASC`,
    )
    .all(slot) as AdminLinkRow[];
}

/** 读取单条链接 */
export function getLink(db: AppDatabase, id: number): AdminLinkRow | undefined {
  return db
    .prepare(
      `SELECT id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date
         FROM links WHERE id = ?`,
    )
    .get(id) as AdminLinkRow | undefined;
}

/** 分区列表 */
export function listLinkGroups(db: AppDatabase): LinkGroupRow[] {
  return db.prepare('SELECT id, title, sort FROM link_groups ORDER BY sort DESC, id ASC').all() as LinkGroupRow[];
}

/** 每个分区下 home_panel 链接数 */
export function countLinksByGroup(db: AppDatabase): Map<number, number> {
  const rows = db
    .prepare("SELECT group_id, COUNT(*) AS n FROM links WHERE slot = 'home_panel' GROUP BY group_id")
    .all() as Array<{ group_id: number; n: number }>;
  return new Map(rows.map((row) => [row.group_id, row.n]));
}

export interface LinkInput {
  readonly id?: number;
  readonly slot: string;
  readonly groupId: number;
  readonly title: string;
  readonly url: string;
  readonly icon: string;
  readonly sort: number;
  readonly target: string;
  readonly visible: boolean;
}

export type LinkSaveResult =
  | { ok: true; id: number; created: boolean }
  | { ok: false; error: string };

/** 图标地址白名单：空、站内绝对路径（不含 `//`，含 `/media/...` 与历史 `/img/...`）、http(s) */
export function isSafeIconPath(icon: string): boolean {
  const value = icon.trim();
  if (value === '') return true;
  if (/^https?:\/\//i.test(value)) return true;
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) return true;
  return false;
}

/** 地址中不允许的字符：空白、引号、尖括号、控制字符（防属性注入与解析歧义） */
const UNSAFE_URL_CHARS = /[\s"'<>`\\\u0000-\u001f\u007f]/;

/**
 * 链接地址二次校验：先过 `safeLinkUrl`，再拒绝带引号/空白/控制字符的地址。
 *
 * `safeLinkUrl` 只做协议前缀白名单，`https://ok/"onmouseover=...` 这类地址在 JSX 里
 * 虽然会被转义，但存进 DB 的脏 URL 会在任何非转义输出点变成隐患，所以入口就拒绝。
 */
export function isSafeLinkUrl(rawUrl: string): boolean {
  const value = rawUrl.trim();
  if (value === '' || value.length > 2000) return false;
  if (safeLinkUrl(value) === '#') return false;
  if (/^https?:\/\//i.test(value) && !/^https?:\/\/[^/?#\s]+/i.test(value)) return false;
  return !UNSAFE_URL_CHARS.test(value);
}

/**
 * 新建 / 更新链接。
 *
 * 校验顺序：slot → 标题 → URL（safeLinkUrl 必须原样通过，否则拒绝）→ 图标路径 → 分区存在性。
 */
export function saveLink(db: AppDatabase, input: LinkInput): LinkSaveResult {
  if (!isLinkSlot(input.slot)) return { ok: false, error: 'slot 只能是 header 或 home_panel' };

  const title = input.title.trim();
  if (title === '') return { ok: false, error: '标题不能为空' };
  if (title.length > 60) return { ok: false, error: '标题不能超过 60 个字符' };

  const rawUrl = input.url.trim();
  if (rawUrl === '') return { ok: false, error: '链接地址不能为空' };
  if (rawUrl.length > 2000) return { ok: false, error: '链接地址过长' };
  if (!isSafeLinkUrl(rawUrl)) {
    return { ok: false, error: '链接地址必须是 http(s):// 或站内以 / 开头的路径，且不能含引号、空白或控制字符' };
  }
  const url = safeLinkUrl(rawUrl);

  const icon = input.icon.trim();
  if (!isSafeIconPath(icon)) return { ok: false, error: '图标地址必须是站内路径或 http(s) 地址' };

  const target = input.target === '_self' ? '_self' : '_blank';
  const visible = input.visible ? 1 : 0;
  const sort = Number.isFinite(input.sort) ? Math.trunc(input.sort) : 0;

  if (input.slot === 'home_panel' && input.groupId !== 0) {
    const group = db.prepare('SELECT id FROM link_groups WHERE id = ?').get(input.groupId) as
      | { id: number }
      | undefined;
    if (group === undefined) return { ok: false, error: '所选分区不存在' };
  }

  const now = Math.floor(Date.now() / 1000);

  if (input.id !== undefined) {
    const existing = getLink(db, input.id);
    if (existing === undefined) return { ok: false, error: '链接不存在' };
    db.prepare(
      `UPDATE links SET slot = ?, group_id = ?, title = ?, url = ?, icon = ?, sort = ?,
                        target = ?, visible = ?
        WHERE id = ?`,
    ).run(input.slot, input.groupId, title, url, icon, sort, target, visible, input.id);
    return { ok: true, id: input.id, created: false };
  }

  const info = db
    .prepare(
      `INSERT INTO links (slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
    .run(input.slot, input.groupId, title, url, icon, sort, target, visible, now);
  return { ok: true, id: Number(info.lastInsertRowid), created: true };
}

/** 删除链接 */
export function deleteLink(db: AppDatabase, id: number): boolean {
  return db.prepare('DELETE FROM links WHERE id = ?').run(id).changes > 0;
}

export type GroupSaveResult = { ok: true; id: number; created: boolean } | { ok: false; error: string };

/**
 * 分区新建 / 更新 / 删除。
 *
 * @param action 'save' | 'delete'
 */
export function saveLinkGroup(
  db: AppDatabase,
  input: { action: 'save'; id?: number; title: string; sort: number } | { action: 'delete'; id: number },
): GroupSaveResult {
  if (input.action === 'delete') {
    const exists = db.prepare('SELECT id FROM link_groups WHERE id = ?').get(input.id) as { id: number } | undefined;
    if (exists === undefined) return { ok: false, error: '分区不存在' };
    const run = db.transaction(() => {
      // 分区删除：其下链接不删，归到「未分组」（group_id=0），避免静默丢数据
      db.prepare('UPDATE links SET group_id = 0 WHERE slot = ? AND group_id = ?').run('home_panel', input.id);
      db.prepare('DELETE FROM link_groups WHERE id = ?').run(input.id);
    });
    run();
    return { ok: true, id: input.id, created: false };
  }

  const title = input.title.trim();
  if (title === '') return { ok: false, error: '分区名称不能为空' };
  if (title.length > 40) return { ok: false, error: '分区名称不能超过 40 个字符' };
  const sort = Number.isFinite(input.sort) ? Math.trunc(input.sort) : 0;

  if (input.id !== undefined) {
    const exists = db.prepare('SELECT id FROM link_groups WHERE id = ?').get(input.id) as { id: number } | undefined;
    if (exists === undefined) return { ok: false, error: '分区不存在' };
    db.prepare('UPDATE link_groups SET title = ?, sort = ? WHERE id = ?').run(title, sort, input.id);
    return { ok: true, id: input.id, created: false };
  }

  const info = db.prepare('INSERT INTO link_groups (title, sort) VALUES (?, ?)').run(title, sort);
  return { ok: true, id: Number(info.lastInsertRowid), created: true };
}

/* --------------------------- 图标上传 --------------------------- */

/** magic bytes → 扩展名 */
const MAGIC_SIGNATURES: ReadonlyArray<{ ext: string; matches: (buf: Buffer) => boolean }> = [
  { ext: 'png', matches: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'jpg', matches: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', matches: (b) => b.length >= 6 && (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a') },
  {
    ext: 'webp',
    matches: (b) => b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

/**
 * 按 magic bytes 识别图片类型。
 *
 * SVG 是文本（`<svg` / `<?xml`），不匹配任何签名 → 自然被拒。
 */
export function sniffImageType(buffer: Buffer): string | null {
  for (const sig of MAGIC_SIGNATURES) {
    if (sig.matches(buffer)) return sig.ext;
  }
  return null;
}

export type IconUploadResult =
  | { ok: true; url: string; bytes: number; ext: string }
  | { ok: false; error: string };

/**
 * 保存上传的图标。
 *
 * 校验：大小（>0 且 ≤2MB）→ magic bytes（png/jpg/webp/gif）→
 * 落 `<mediaDir>/icon/<YYYYMM>/<sha256前16>.<ext>`，对外 URL `/media/icon/...`。
 * 文件名完全由内容摘要决定，不含原文件名等用户输入。
 */
export async function saveIconUpload(
  mediaDir: string,
  buffer: Buffer,
  declaredName: string,
): Promise<IconUploadResult> {
  if (buffer.byteLength === 0) return { ok: false, error: '文件为空' };
  if (buffer.byteLength > ICON_MAX_BYTES) return { ok: false, error: '图标不能超过 2MB' };

  const declaredExt = (declaredName.split('.').pop() ?? '').toLowerCase();
  if (declaredExt === 'svg' || declaredExt === 'svgz') return { ok: false, error: '不支持 SVG 图标' };

  const ext = sniffImageType(buffer);
  if (ext === null) return { ok: false, error: '图标必须是 png / jpg / webp / gif 图片' };

  // 头部匹配但正文夹带 HTML/脚本标记的文件（常见于把网页改名成 .png）一律拒绝：
  // 即便 content-type + nosniff 已能挡住执行，也不该把这类内容存进静态目录。
  const head = buffer.subarray(0, Math.min(buffer.byteLength, 8192)).toString('latin1').toLowerCase();
  if (/<script|<html|<iframe|<svg|javascript:|onerror\s*=/.test(head)) {
    return { ok: false, error: '文件内容不是有效的图片' };
  }

  const digest = createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const fileName = `${digest}.${ext}`;
  const relative = `${mediaSubDir('icon')}/${fileName}`;
  const dir = join(mediaDir, mediaSubDir('icon'));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, fileName), buffer, { flag: 'w' });

  return { ok: true, url: mediaUrl(relative), bytes: buffer.byteLength, ext };
}
