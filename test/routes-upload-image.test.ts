/**
 * POST /upload/image 路由测试（2026-12-25，正文图片上传）。
 *
 * 覆盖：未登录 401、缺/错 CSRF 403、合法 PNG 上传 200 且返回 /upload/attach/... URL、
 * 非图片 400、超限 413、返回的 URL 可通过静态路由 GET 到（若文件在 dataDir 下）。
 */

import { describe, expect, it, afterEach } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeEnv, TestClient, PNG_1X1, insertAdmin, type TestEnv } from './admin-helpers.js';

const envs: TestEnv[] = [];

afterEach(() => {
  while (envs.length > 0) envs.pop()?.cleanup();
});

function newEnv(): TestEnv {
  const env = makeEnv();
  envs.push(env);
  return env;
}

describe('POST /upload/image', () => {
  it('未登录返回 401 JSON', async () => {
    const env = newEnv();
    const client = new TestClient(env);
    const res = await client.postFile('/upload/image', {}, { field: 'file', name: 'a.png', type: 'image/png', bytes: PNG_1X1 });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
  });

  it('登录但缺 CSRF 返回 403', async () => {
    const env = newEnv();
    const admin = insertAdmin(env.db);
    const client = new TestClient(env);
    client.loginAs(admin.uid);
    const res = await client.postFile('/upload/image', {}, { field: 'file', name: 'a.png', type: 'image/png', bytes: PNG_1X1 });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  it('登录 + 正确 CSRF + PNG → 200，返回 /upload/attach/YYYYMM/<hash>.png，文件落盘', async () => {
    const env = newEnv();
    const admin = insertAdmin(env.db);
    const client = new TestClient(env);
    client.loginAs(admin.uid);
    const token = await client.primeCsrf('/my');

    const res = await client.postFile(
      '/upload/image',
      { _csrf: token },
      { field: 'file', name: 'photo.png', type: 'image/png', bytes: PNG_1X1 },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; url: string };
    expect(body.ok).toBe(true);
    expect(body.url).toMatch(/^\/upload\/attach\/\d{6}\/[0-9a-f]{16}\.png$/);

    // 文件确实落在 dataDir/upload/attach/<ym>/ 下
    const dirs = readdirSync(join(env.dataDir, 'upload', 'attach'));
    expect(dirs).toHaveLength(1);
    const files = readdirSync(join(env.dataDir, 'upload', 'attach', dirs[0]!));
    expect(files).toContain(body.url.split('/').pop());

    // 返回的 URL 能被静态路由 GET 到
    const fetched = await client.request(body.url);
    expect(fetched.status).toBe(200);
  });

  it('非图片内容（哪怕伪装成 .png）返回 400', async () => {
    const env = newEnv();
    const admin = insertAdmin(env.db);
    const client = new TestClient(env);
    client.loginAs(admin.uid);
    const token = await client.primeCsrf('/my');

    const res = await client.postFile(
      '/upload/image',
      { _csrf: token },
      { field: 'file', name: 'evil.png', type: 'image/png', bytes: new TextEncoder().encode('<script>alert(1)</script>') },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('图片');
  });

  it('超过 2MB 被拒绝（413 或 400，取决于体限中间件先触发还是业务校验）', async () => {
    const env = newEnv();
    const admin = insertAdmin(env.db);
    const client = new TestClient(env);
    client.loginAs(admin.uid);
    const token = await client.primeCsrf('/my');

    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    big.set(PNG_1X1.subarray(0, 8), 0);
    const res = await client.postFile('/upload/image', { _csrf: token }, { field: 'file', name: 'big.png', type: 'image/png', bytes: big });
    expect([400, 413]).toContain(res.status);
    const body = (await res.json()) as { ok: boolean; error?: string };
    expect(body.ok).toBe(false);
  });
});
