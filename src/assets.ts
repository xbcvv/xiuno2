/**
 * 静态资源读取（`/media/*`、`/upload/*`）。
 *
 * `/media/*` 对应 `<mediaDir>`（站点运营图，默认 `<dataDir>/media`）；
 * `/upload/*` 对应 `<dataDir>/upload`（用户内容：附件、头像）。
 * 旧站 `/img/*` 路由已下线（1.0.26），历史上的 `/img/...` 引用在启动时由迁移改写为 `/media/...`。
 *
 * 安全约束：
 * 1. 请求路径先做 URL 解码，再逐段校验，拒绝任何 `..`、`.`、空段与 NUL；
 * 2. 解析后的真实路径（realpath）必须仍在对应根目录内（防符号链接逃逸）；
 * 3. 只允许普通文件；不存在的路径统一 404，不泄露目录结构。
 */

import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';

/** 允许直出的静态目录名（用户内容目录，挂在 `<dataDir>` 下） */
export const ASSET_DIRS = ['upload'] as const;
export type AssetDir = (typeof ASSET_DIRS)[number];

/** 静态根集合：用户内容目录在 dataDir 下，站点媒体目录独立（mediaDir） */
export type AssetRoot = AssetDir | 'media';

/** 解析某个静态根的真实绝对路径 */
export function assetRootPath(dataDir: string, mediaDir: string, root: AssetRoot): string {
  return root === 'media' ? mediaDir : join(dataDir, root);
}

/** 扩展名 → Content-Type；未知类型按二进制流输出 */
const MIME_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
};

/** 静态资源长缓存（文件名不可变，旧站引用也不需要失效） */
export const ASSET_CACHE_CONTROL = 'public, max-age=2592000, immutable';

export type ResolveAssetResult =
  | { ok: true; absolutePath: string; size: number; contentType: string }
  | { ok: false; reason: 'invalid' | 'not_found' };

export function contentTypeFor(path: string): string {
  return MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * 把相对请求路径规范化成安全的段数组。
 *
 * @returns 段数组；含可疑片段时返回 null
 */
export function splitSafeSegments(relativePath: string): string[] | null {
  if (relativePath === '' || relativePath.includes('\0')) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(relativePath);
  } catch {
    // 非法百分号编码
    return null;
  }
  // 解码后可能再次出现编码的斜杠/点，二次解码检查，防 `%252e%252e`
  if (/%2e|%2f|%5c/i.test(decoded)) return null;
  if (decoded.includes('\0')) return null;

  const normalized = decoded.replace(/\\/g, '/');

  // 拒绝 Windows 盘符、UNC 与绝对路径
  if (isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) return null;

  const segments = normalized.split('/');
  const cleaned: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return null;
    if (segment.startsWith('.')) return null;
    cleaned.push(segment);
  }
  return cleaned.length === 0 ? null : cleaned;
}

/** 判断 child 是否位于 root 之内（含 root 本身） */
export function isInsideRoot(root: string, child: string): boolean {
  if (child === root) return true;
  const prefix = root.endsWith(sep) ? root : root + sep;
  return child.startsWith(prefix);
}

/**
 * 解析静态资源请求为磁盘上的真实文件。
 *
 * @param rootDir 静态根目录的绝对路径（`<dataDir>/upload` 或 `<mediaDir>`）
 * @param relativePath 请求路径中目录之后的部分（已解码或未解码均可）
 */
export async function resolveAsset(
  rootDir: string,
  relativePath: string,
): Promise<ResolveAssetResult> {
  const segments = splitSafeSegments(relativePath);
  if (segments === null) return { ok: false, reason: 'invalid' };

  const rootResolved = resolve(rootDir);
  const candidate = resolve(rootResolved, ...segments);

  // 字符串级兜底：即使上面的段校验被绕过，也不允许跳出根目录
  if (!isInsideRoot(rootResolved, candidate)) return { ok: false, reason: 'invalid' };

  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await realpath(rootResolved);
    realFile = await realpath(candidate);
  } catch {
    return { ok: false, reason: 'not_found' };
  }

  // realpath 之后再次确认：挡住指向根目录外的符号链接
  if (!isInsideRoot(realRoot, realFile)) return { ok: false, reason: 'invalid' };

  try {
    const info = await stat(realFile);
    if (!info.isFile()) return { ok: false, reason: 'not_found' };
    return { ok: true, absolutePath: realFile, size: info.size, contentType: contentTypeFor(realFile) };
  } catch {
    return { ok: false, reason: 'not_found' };
  }
}

/** 由静态根 + 段数组拼出磁盘路径（迁移/测试用） */
export function assetPath(rootDir: string, segments: readonly string[]): string {
  return join(rootDir, ...segments);
}
