/**
 * 后台图片上传（横幅 / 轮播图）。
 *
 * 落盘位置：`<mediaDir>/<kind>/YYYYMM/<随机>.<ext>`，对外 URL 为 `/media/<kind>/...`。
 * 站点装饰图属于需要备份的运营资产，与帖子附件（`/upload/*`）分开存放：
 * 备份/搬迁只需拷 `mediaDir` 一个目录，DB 里存的是对外 URL，换目录不用改代码。
 *
 * 安全：只用文件头识别真实类型（不信任客户端 Content-Type 与扩展名），
 * 文件名由服务端随机生成，永不使用上传名。
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectImageExt } from '../avatar.js';
import { mediaSubDir, mediaUrl, type MediaKind } from '../storage.js';

/** 单张图上限 5MB */
export const SITE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export type SiteImageResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * 保存一张站点装饰图。
 *
 * @param kind 仅用于目录归类（banner / carousel），不参与安全判断
 */
export function saveSiteImage(
  mediaDir: string,
  bytes: Uint8Array,
  kind: 'banner' | 'carousel' | 'site' | 'forum',
  now: Date = new Date(),
): SiteImageResult {
  if (bytes.byteLength === 0) return { ok: false, error: '文件为空' };
  if (bytes.byteLength > SITE_IMAGE_MAX_BYTES) return { ok: false, error: '图片不能超过 5MB' };

  const ext = detectImageExt(bytes);
  if (ext === null) return { ok: false, error: '只支持 PNG / JPG / GIF / WebP 图片' };

  const fileName = `${kind}-${randomBytes(8).toString('hex')}.${ext}`;
  // 站点介绍图 → site/，版块图标 → forum/，横幅/轮播 → 各自目录
  const subKind: MediaKind = kind === 'site' ? 'site' : kind === 'forum' ? 'forum' : kind;
  const relative = `${mediaSubDir(subKind, now)}/${fileName}`;

  try {
    const dir = join(mediaDir, mediaSubDir(subKind, now));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, fileName), bytes, { flag: 'wx' });
  } catch {
    return { ok: false, error: '保存图片失败，请重试' };
  }

  return { ok: true, url: mediaUrl(relative) };
}
