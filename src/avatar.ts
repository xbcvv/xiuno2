/**
 * 头像：URL 推导 + 上传落盘规则。
 *
 * 旧站语义：`users.avatar` 存时间戳（用于刷新缓存），文件固定放在
 * `upload/avatar/<uid 前三位 0 补齐>/<uid>.png`。
 * 为兼容旧数据，本模块保留该格式，并额外支持时间戳后带扩展名（`123.jpg`）的写法。
 */

import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 默认头像（public 目录内） */
export const DEFAULT_AVATAR_URL = '/static/img/avatar.png';

/** 支持的头像扩展名（小写） */
export type AvatarExt = 'png' | 'jpg' | 'jpeg' | 'gif' | 'webp';

/** uid → 三位分桶目录（与旧站 upload/avatar/000/1.png 一致） */
export function avatarBucket(uid: number): string {
  return String(Math.max(0, Math.trunc(uid))).padStart(9, '0').slice(0, 3);
}

/**
 * 推导头像 URL。
 *
 * - 空值 → 默认头像；
 * - 完整 URL / 以 `/` 开头 → 原样返回；
 * - `时间戳` 或 `时间戳.ext` → `/upload/avatar/<bucket>/<uid>.<ext>?<时间戳>`；
 * - 其它无法识别的值 → 默认头像（绝不把用户可控字符串直接塞进 src）。
 */
export function avatarUrlOf(uid: number, avatar: string, fallback = DEFAULT_AVATAR_URL): string {
  const value = avatar.trim();
  if (value === '') return fallback;
  if (/^(https?:)?\/\//i.test(value) || value.startsWith('/')) return value;
  const matched = /^(\d{1,20})(?:\.(png|jpe?g|gif|webp))?$/i.exec(value);
  if (matched === null) return fallback;
  const stamp = matched[1] ?? '';
  const rawExt = (matched[2] ?? 'png').toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  return `/upload/avatar/${avatarBucket(uid)}/${Math.trunc(uid)}.${ext}?${stamp}`;
}

/** 按文件头识别图片类型；识别失败返回 null */
export function detectImageExt(bytes: Uint8Array): AvatarExt | null {
  if (bytes.length < 12) return null;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((byte, index) => bytes[index] === byte)) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  const head6 = String.fromCharCode(...bytes.slice(0, 6));
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/** 头像文件绝对路径 */
export function avatarFilePath(dataDir: string, uid: number, ext: AvatarExt): string {
  const effective = ext === 'jpeg' ? 'jpg' : ext;
  return join(dataDir, 'upload', 'avatar', avatarBucket(uid), `${Math.trunc(uid)}.${effective}`);
}

/**
 * 写入头像文件，并清掉同 uid 的其它扩展名旧文件。
 *
 * @returns 写入的扩展名（jpeg 归一为 jpg）
 */
export function writeAvatarFile(dataDir: string, uid: number, bytes: Uint8Array, ext: AvatarExt): AvatarExt {
  const effective = ext === 'jpeg' ? 'jpg' : ext;
  const dir = join(dataDir, 'upload', 'avatar', avatarBucket(uid));
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (name.startsWith(`${Math.trunc(uid)}.`)) {
      try {
        rmSync(join(dir, name), { force: true });
      } catch {
        // 删除旧头像失败不影响新文件写入
      }
    }
  }
  writeFileSync(avatarFilePath(dataDir, uid, effective), bytes);
  return effective;
}
