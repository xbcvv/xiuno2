/**
 * 正文图片上传（src/upload-image.ts）的单元测试。
 *
 * 覆盖：类型识别（按文件头，不信扩展名）、大小上限、幂等哈希命名、
 * 目录按 YYYYMM 分层、URL 形态与静态路由前缀 `/upload/attach/...` 一致。
 */

import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveAttachImage, UPLOAD_IMAGE_MAX_BYTES } from '../src/upload-image.js';

const dirs: string[] = [];

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xiuno2-upload-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** 最小 PNG 文件头（足够通过 detectImageExt） */
function pngBytes(extra = 0): Uint8Array {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  // detectImageExt 要求至少 12 字节（头像上传的同一套校验）
  return Uint8Array.from([...head, ...new Array(4 + extra).fill(0)]);
}

/** 最小 JPEG 文件头 */
function jpegBytes(): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}

/** 最小 GIF 文件头 */
function gifBytes(): Uint8Array {
  return Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00]);
}

/** 最小 WEBP（RIFF....WEBP） */
function webpBytes(): Uint8Array {
  return Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
}

describe('saveAttachImage', () => {
  it('PNG 落盘到 upload/attach/YYYYMM/<hash>.png 并返回 /upload/attach/... URL', () => {
    const dataDir = tempDataDir();
    const result = saveAttachImage(dataDir, pngBytes(8), new Date(Date.UTC(2026, 11, 25)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ext).toBe('png');
    expect(result.url).toMatch(/^\/upload\/attach\/202612\/[0-9a-f]{16}\.png$/);
    expect(result.url).toBe('/upload/attach/202612/' + result.absolutePath.split('/').pop());
    expect(existsSync(result.absolutePath)).toBe(true);
  });

  it('JPEG / GIF / WEBP 都按文件头识别', () => {
    const dataDir = tempDataDir();
    for (const [bytes, ext] of [[jpegBytes(), 'jpg'], [gifBytes(), 'gif'], [webpBytes(), 'webp']] as const) {
      const result = saveAttachImage(dataDir, bytes, new Date(Date.UTC(2026, 0, 5)));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.ext).toBe(ext);
    }
  });

  it('非图片内容被拒绝（哪怕扩展名写成 .png）', () => {
    const dataDir = tempDataDir();
    const result = saveAttachImage(dataDir, new TextEncoder().encode('<script>alert(1)</script>'));
    expect(result.ok).toBe(false);
  });

  it('空文件被拒绝', () => {
    expect(saveAttachImage(tempDataDir(), new Uint8Array(0)).ok).toBe(false);
  });

  it('超过 2MB 被拒绝', () => {
    const dataDir = tempDataDir();
    const tooBig = new Uint8Array(UPLOAD_IMAGE_MAX_BYTES + 1);
    tooBig.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const result = saveAttachImage(dataDir, tooBig);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('2MB');
  });

  it('同一张图重复上传幂等（同一文件名，不产生新文件）', () => {
    const dataDir = tempDataDir();
    const now = new Date(Date.UTC(2026, 5, 1));
    const a = saveAttachImage(dataDir, pngBytes(4), now);
    const b = saveAttachImage(dataDir, pngBytes(4), now);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.url).toBe(b.url);
    const files = readdirSync(join(dataDir, 'upload', 'attach', '202606'));
    expect(files).toHaveLength(1);
  });

  it('内容不同 → 文件名不同', () => {
    const dataDir = tempDataDir();
    const now = new Date(Date.UTC(2026, 5, 1));
    const a = saveAttachImage(dataDir, pngBytes(1), now);
    const b = saveAttachImage(dataDir, pngBytes(2), now);
    if (!a.ok || !b.ok) throw new Error('unexpected');
    expect(a.url).not.toBe(b.url);
  });
});
