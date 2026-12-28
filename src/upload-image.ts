/**
 * 正文图片上传（可视化编辑器「图片」按钮用）。
 *
 * 规则：
 * - 仅登录用户可上传；
 * - 只收位图（png/jpg/gif/webp），按文件头识别类型，不信扩展名与 Content-Type；
 * - 单文件上限 2MB（与后台图标上传一致）；
 * - 落盘 `data/upload/attach/<YYYYMM>/<sha256 前 16 位>.<ext>`，文件名由内容哈希决定，
 *   同一图片重复上传不会产生新文件（幂等）；
 * - 返回站内 URL `/upload/attach/<YYYYMM>/<hash>.<ext>`，与旧站 `/upload/...` 路径规范一致（PR-004）。
 *
 * 安全：不接受客户端提供的文件名（只用于日志/错误信息），不写用户可控路径；
 * 文件写入用 `wx` 先建临时名再原子重命名，避免并发写坏。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectImageExt, type AvatarExt } from './avatar.js';

/** 单张图片上限（字节） */
export const UPLOAD_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export interface SavedImage {
  readonly ok: true;
  /** 站内 URL，可直接写进 <img src> */
  readonly url: string;
  /** 落盘绝对路径 */
  readonly absolutePath: string;
  /** 归一后的扩展名 */
  readonly ext: AvatarExt;
  /** 字节数 */
  readonly bytes: number;
}

export interface ImageError {
  readonly ok: false;
  readonly error: string;
}

/** 年月目录（YYYYMM，按当前时间） */
function monthDir(now: Date): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}${month}`;
}

/**
 * 保存正文图片。
 *
 * @param dataDir 数据根目录（容器内 /data/xiuno2）
 * @param bytes   文件字节
 * @param now     可注入的时间（测试用）
 */
export function saveAttachImage(
  dataDir: string,
  bytes: Uint8Array,
  now: Date = new Date(),
): SavedImage | ImageError {
  if (bytes.byteLength === 0) return { ok: false, error: '文件为空' };
  if (bytes.byteLength > UPLOAD_IMAGE_MAX_BYTES) return { ok: false, error: '图片不能超过 2MB' };

  const ext = detectImageExt(bytes);
  if (ext === null) return { ok: false, error: '仅支持 png / jpg / gif / webp 图片' };

  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const dirName = monthDir(now);
  const fileName = `${hash}.${ext}`;
  const dir = join(dataDir, 'upload', 'attach', dirName);
  const absolutePath = join(dir, fileName);

  try {
    mkdirSync(dir, { recursive: true });
    // 先写临时文件再 rename，避免并发读时看到半个文件
    const tmpPath = join(dir, `.${fileName}.${process.pid}.tmp`);
    writeFileSync(tmpPath, bytes, { flag: 'wx' });
    renameSync(tmpPath, absolutePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('EEXIST')) {
      return { ok: false, error: '保存图片失败，请重试' };
    }
  }

  return {
    ok: true,
    url: `/upload/attach/${dirName}/${fileName}`,
    absolutePath,
    ext,
    bytes: bytes.byteLength,
  };
}
