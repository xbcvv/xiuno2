/**
 * 附件：上传、绑定帖子、按帖子列出、下载。
 *
 * 与旧站（`route/attach.php` + `model/attach.func.php`）的差别只在实现方式：
 * - 旧站把上传结果先塞进 PHP session，发帖时再从 session 搬到 `upload/attach`；
 * - 这里上传即落盘并写 `attaches` 行（`tid=pid=0` 表示「未绑定」），发帖/编辑时
 *   用 `bindAttaches()` 把本人名下的未绑定附件挂到该帖。不依赖 session，
 *   多标签页并发上传也不会互相覆盖。
 *
 * 铁律：
 * - 扩展名白名单来自后台 `attach.allowedExt`，大小上限来自 `attach.maxSize`；
 * - 落盘文件名由服务端生成（`<uid>_<随机>.<ext>`），**从不使用客户端文件名**；
 * - 只允许绑定「本人 + 未绑定」的附件，防止越权把别人的附件挂到自己帖子上；
 * - 下载路径先按正则校验 `YYYYMM/文件名`，再拼接并核对仍在 upload 目录内。
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { AppDatabase } from './db.js';
import { nowSeconds } from './admin/schema.js';
import { readSetting } from './settings.js';

/** 兜底白名单（与设置项默认值一致） */
const FALLBACK_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'zip', 'rar', '7z', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt'];

/** 单帖最多附件数（防刷） */
export const MAX_ATTACH_PER_POST = 20;

export type AttachType = 'image' | 'archive' | 'document' | 'media' | 'other';

export interface AttachRow {
  aid: number;
  tid: number;
  pid: number;
  uid: number;
  filesize: number;
  width: number;
  height: number;
  filename: string;
  orgfilename: string;
  filetype: string;
  create_date: number;
  downloads: number;
  isimage: number;
}

/** 视图用：已在服务端算好 URL 与展示字段 */
export interface AttachView {
  aid: number;
  name: string;
  size: number;
  /** 人类可读大小，如 1.2 MB */
  sizeText: string;
  type: AttachType;
  isImage: boolean;
  /** 直接访问地址（图片可内联展示） */
  url: string;
  /** 强制下载地址 */
  downloadUrl: string;
}

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp']);
const ARCHIVE_EXT = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']);
const DOC_EXT = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv']);
const MEDIA_EXT = new Set(['mp3', 'wav', 'flac', 'mp4', 'mkv', 'mov', 'avi', 'webm']);

/** 扩展名（小写、无点）；无扩展名返回空串 */
export function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
}

/** 人类可读大小 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** 按扩展名归类（旧站 `attach_type()` 的等价实现） */
export function attachTypeOf(ext: string): AttachType {
  const e = ext.toLowerCase();
  if (IMAGE_EXT.has(e)) return 'image';
  if (ARCHIVE_EXT.has(e)) return 'archive';
  if (DOC_EXT.has(e)) return 'document';
  if (MEDIA_EXT.has(e)) return 'media';
  return 'other';
}

/** 允许的扩展名清单（读设置，异常时回落默认） */
export function allowExtList(db: AppDatabase): string[] {
  const raw = readSetting(db, 'attach.allowedExt', '').trim();
  if (raw === '') return [...FALLBACK_EXT];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...FALLBACK_EXT];
    const list = parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().toLowerCase().replace(/^\./, ''))
      .filter((item) => /^[a-z0-9]{1,10}$/.test(item));
    return list.length > 0 ? list : [...FALLBACK_EXT];
  } catch {
    return [...FALLBACK_EXT];
  }
}

/** 单文件上限（字节）：设置项按 MB 存，非法值回落 10MB，最多 100MB */
export function attachMaxBytes(db: AppDatabase): number {
  const raw = Number(readSetting(db, 'attach.maxSize', '10'));
  const mb = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 100) : 10;
  return mb * 1024 * 1024;
}

/** 允许的图片直出类型（下载地址内联展示用） */
export const ATTACH_IMAGE_MIME: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

export interface SaveAttachInput {
  readonly uid: number;
  /** 客户端文件名（仅用于取扩展名与展示名，不参与落盘路径） */
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly now?: Date;
}

export type SaveAttachResult =
  | { ok: true; view: AttachView; aid: number }
  | { ok: false; error: string };

/** 年月目录（本地时间，便于运营直接按目录找文件） */
function monthDir(now: Date): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** 清洗展示名：去掉路径与控制字符，限制长度 */
export function cleanOrgName(raw: string): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned.slice(0, 120) || '未命名文件';
}

/**
 * 保存一个附件（上传即落盘 + 建未绑定记录）。
 */
export function saveAttach(db: AppDatabase, dataDir: string, input: SaveAttachInput): SaveAttachResult {
  if (input.bytes.byteLength === 0) return { ok: false, error: '文件为空' };
  const maxBytes = attachMaxBytes(db);
  if (input.bytes.byteLength > maxBytes) {
    return { ok: false, error: `附件不能超过 ${formatSize(maxBytes)}` };
  }

  const ext = extOf(input.name);
  if (ext === '') return { ok: false, error: '文件缺少扩展名，无法识别类型' };
  const allowed = allowExtList(db);
  if (!allowed.includes(ext)) return { ok: false, error: `不允许上传 .${ext} 类型的文件` };

  const now = input.now ?? new Date();
  const dirName = monthDir(now);
  const fileName = `${Math.trunc(input.uid)}_${randomBytes(8).toString('hex')}.${ext}`;
  const dir = join(dataDir, 'upload', 'attach', dirName);
  const absolutePath = join(dir, fileName);

  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(absolutePath, input.bytes, { flag: 'wx' });
  } catch {
    return { ok: false, error: '保存附件失败，请重试' };
  }

  const orgfilename = cleanOrgName(input.name);
  const type = attachTypeOf(ext);
  const info = db
    .prepare(
      `INSERT INTO attaches (tid, pid, uid, filesize, width, height, filename, orgfilename, filetype, create_date, downloads, isimage)
       VALUES (0, 0, ?, ?, 0, 0, ?, ?, ?, ?, 0, ?)`,
    )
    .run(input.uid, input.bytes.byteLength, `${dirName}/${fileName}`, orgfilename, type, nowSeconds(), type === 'image' ? 1 : 0);
  const aid = Number(info.lastInsertRowid);

  return {
    ok: true,
    aid,
    view: attachViewOf({
      aid,
      tid: 0,
      pid: 0,
      uid: input.uid,
      filesize: input.bytes.byteLength,
      width: 0,
      height: 0,
      filename: `${dirName}/${fileName}`,
      orgfilename,
      filetype: type,
      create_date: nowSeconds(),
      downloads: 0,
      isimage: type === 'image' ? 1 : 0,
    }),
  };
}

/** 记录 → 视图（URL 统一为站内路径） */
export function attachViewOf(row: AttachRow): AttachView {
  const ext = extOf(row.filename);
  const type = (row.filetype as AttachType) || attachTypeOf(ext);
  return {
    aid: row.aid,
    name: row.orgfilename,
    size: row.filesize,
    sizeText: formatSize(row.filesize),
    type,
    isImage: type === 'image',
    url: `/upload/attach/${row.filename}`,
    downloadUrl: `/attach-download/${row.aid}`,
  };
}

/** 按 pid 列出附件（按 aid 升序，即上传顺序） */
export function listAttachesByPid(db: AppDatabase, pid: number): AttachView[] {
  const rows = db
    .prepare(
      `SELECT aid, tid, pid, uid, filesize, width, height, filename, orgfilename, filetype, create_date, downloads, isimage
         FROM attaches WHERE pid = ? ORDER BY aid ASC`,
    )
    .all(pid) as AttachRow[];
  return rows.map(attachViewOf);
}

/** 按 tid 统计附件数（主题页展示「附件 N」用，暂未使用） */
export function countAttachesByTid(db: AppDatabase, tid: number): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM attaches WHERE tid = ?').get(tid) as { n: number } | undefined;
  return row?.n ?? 0;
}

/**
 * 把「本人名下、尚未绑定」的附件挂到某个帖子。
 *
 * @returns 实际绑定的条数（非法 aid 静默跳过，不报错——上传列表可能包含已删项）
 */
export function bindAttaches(
  db: AppDatabase,
  input: { readonly aids: readonly number[]; readonly uid: number; readonly tid: number; readonly pid: number },
): number {
  const aids = input.aids
    .filter((aid) => Number.isSafeInteger(aid) && aid > 0)
    .slice(0, MAX_ATTACH_PER_POST);
  if (aids.length === 0) return 0;

  const placeholders = aids.map(() => '?').join(', ');
  const info = db
    .prepare(
      `UPDATE attaches SET tid = ?, pid = ? WHERE aid IN (${placeholders}) AND uid = ? AND pid = 0`,
    )
    .run(input.tid, input.pid, ...aids, input.uid);
  return info.changes;
}

/** 解析表单里的 aid 列表（逗号/空格分隔） */
export function parseAids(raw: string | undefined): number[] {
  if ((raw ?? '').trim() === '') return [];
  return (raw ?? '')
    .split(/[\s,]+/)
    .filter((part) => /^\d+$/.test(part))
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .slice(0, MAX_ATTACH_PER_POST);
}

/** 读取附件记录 */
export function getAttach(db: AppDatabase, aid: number): AttachRow | undefined {
  return db
    .prepare(
      `SELECT aid, tid, pid, uid, filesize, width, height, filename, orgfilename, filetype, create_date, downloads, isimage
         FROM attaches WHERE aid = ?`,
    )
    .get(aid) as AttachRow | undefined;
}

/**
 * 把 `YYYYMM/<文件名>` 解析为绝对路径。
 *
 * 只接受「6 位数字目录 + 单段文件名」，任何 `..`、子目录、反斜杠都会被拒绝；
 * 再核对结果仍位于 `<dataDir>/upload/attach` 下。
 */
export function attachAbsolutePath(dataDir: string, filename: string): string | undefined {
  if (!/^\d{6}\/[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10}$/.test(filename)) return undefined;
  const root = resolve(dataDir, 'upload', 'attach');
  const absolute = resolve(root, filename);
  if (!absolute.startsWith(root + sep)) return undefined;
  return absolute;
}

/** 下载计数 +1（下载成功时调用） */
export function increaseDownloads(db: AppDatabase, aid: number): void {
  db.prepare('UPDATE attaches SET downloads = downloads + 1 WHERE aid = ?').run(aid);
}
