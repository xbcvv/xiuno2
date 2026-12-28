import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { assetRootPath, resolveAsset } from '../src/assets.js';

let dataDir: string;
let cleanup: () => void;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xiuno2-assets-'));
  mkdirSync(join(dataDir, 'upload', 'attach', '202202'), { recursive: true });
  mkdirSync(join(dataDir, 'media', 'icon', '202612'), { recursive: true });
  writeFileSync(join(dataDir, 'upload', 'attach', '202202', '1_demo.png'), 'PNGDATA');
  writeFileSync(join(dataDir, 'media', 'icon', '202612', 'icon.svg'), '<svg/>');

  // 根目录外的「敏感文件」，用于验证穿越不可读
  writeFileSync(join(dataDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_UPLOAD');

  const db = createDb({ path: join(dataDir, 'xiuno2.db') });
  const app = createApp({ db, dataDir });
  cleanup = () => {
    if (db.open) db.close();
    rmSync(dataDir, { recursive: true, force: true });
  };
  currentApp = app;
});

let currentApp: ReturnType<typeof createApp>;

afterEach(() => {
  cleanup();
});

async function expectBlocked(path: string): Promise<void> {
  const res = await currentApp.request(path);
  expect([403, 404]).toContain(res.status);
  const body = await res.text();
  expect(body).not.toContain('TOP_SECRET_OUTSIDE_UPLOAD');
  expect(body).not.toContain('PNGDATA');
  expect(body).not.toMatch(/root:.*:0:0:/);
}

describe('静态资源防目录穿越', () => {
  it('正常文件可访问，带长缓存头', async () => {
    const res = await currentApp.request('/upload/attach/202202/1_demo.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('max-age=2592000');
    expect(await res.text()).toBe('PNGDATA');
  });

  it('/upload/../../../etc/passwd 被拒绝', async () => {
    await expectBlocked('/upload/../../../etc/passwd');
  });

  it('/media/%2e%2e%2f 编码穿越被拒绝', async () => {
    await expectBlocked('/media/%2e%2e%2f');
    await expectBlocked('/media/%2e%2e%2fsecret.txt');
    await expectBlocked('/upload/%2e%2e%2f%2e%2e%2fetc%2fpasswd');
  });

  it('双重编码穿越被拒绝', async () => {
    await expectBlocked('/upload/%252e%252e%252fsecret.txt');
  });

  it('反斜杠与 NUL 被拒绝', async () => {
    await expectBlocked('/upload/..%5c..%5csecret.txt');
    await expectBlocked('/upload/attach/202202/1_demo.png%00.png');
  });

  it('访问上传根之外的 sibling 文件（secret.txt）被拒绝', async () => {
    // 直接在 upload 根下的文件不受影响，但根外文件必须挡住
    await expectBlocked('/upload/../secret.txt');
    await expectBlocked('/upload/..%2fsecret.txt');
  });

  it('resolveAsset 对符号链接逃逸返回 invalid', async () => {
    symlinkSync(join(dataDir, 'secret.txt'), join(dataDir, 'upload', 'link.txt'));
    const result = await resolveAsset(assetRootPath(dataDir, join(dataDir, 'media'), 'upload'), 'link.txt');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invalid');
  });

  it('resolveAsset 拒绝 .. 段与绝对路径', async () => {
    const uploadRoot = assetRootPath(dataDir, join(dataDir, 'media'), 'upload');
    expect((await resolveAsset(uploadRoot, '../secret.txt')).ok).toBe(false);
    expect((await resolveAsset(uploadRoot, '/etc/passwd')).ok).toBe(false);
    expect((await resolveAsset(uploadRoot, 'attach/../../secret.txt')).ok).toBe(false);
    expect((await resolveAsset(uploadRoot, '')).ok).toBe(false);
  });

  it('不存在的文件返回 404', async () => {
    const res = await currentApp.request('/upload/attach/202202/nope.png');
    expect(res.status).toBe(404);
  });

  it('目录请求不返回目录内容', async () => {
    const res = await currentApp.request('/upload/attach/');
    expect(res.status).toBe(404);
  });

  it('/media 正常文件可访问（站点媒体目录）', async () => {
    const res = await currentApp.request('/media/icon/202612/icon.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
  });

  it('旧 /img/* 路由已下线（返回 404）', async () => {
    const res = await currentApp.request('/media/../img/nav/icon.svg');
    expect([403, 404]).toContain(res.status);
    const res2 = await currentApp.request('/img/nav/icon.svg');
    expect(res2.status).toBe(404);
  });
});
