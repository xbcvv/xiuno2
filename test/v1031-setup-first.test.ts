/**
 * v1.0.31 首次启动流程：不再自动建默认管理员，改为 /admin/setup 自设强口令。
 *
 * 变更动机：旧实现空库启动即写入一个公开已知的固定弱口令（且短于自身 8 位策略），
 * 且该口令写在源码与 README 里，仓库公开后等于向全网公布默认口令。
 *
 * 验证方式：不只看服务端 200/302，必须用真实浏览器走一遍
 * 「访问 /admin/login → 自动到 /admin/setup → 创建管理员 → 进后台 → 初始化入口关闭」。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeEnv, TestClient, type TestEnv } from './admin-helpers.js';
import { startServer, type RunningServer } from '../src/server.js';
import { createDb } from '../src/db.js';
import { ensureAdminSchema } from '../src/admin/schema.js';
import { hasAdmin } from '../src/admin/accounts.js';
import { MIN_PASSWORD_LENGTH } from '../src/auth.js';

const envs: TestEnv[] = [];
const leftovers: Array<() => void> = [];

function env(): TestEnv {
  const e = makeEnv();
  envs.push(e);
  return e;
}

afterEach(() => {
  while (envs.length > 0) envs.pop()?.cleanup();
  while (leftovers.length > 0) leftovers.pop()?.();
});

describe('v1.0.31 · 空库首次启动不再自动建号', () => {
  it('/admin/login 无管理员时 302 到 /admin/setup', async () => {
    const e = env();
    const res = await new TestClient(e).get('/admin/login');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/setup');
  });

  it('/admin/setup 空库可打开，表单带 minlength=8 与「至少 8 个字符」提示', async () => {
    const e = env();
    const res = await new TestClient(e).get('/admin/setup');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('初始化管理员');
    expect(html).toContain(`minlength="${MIN_PASSWORD_LENGTH}"`);
    expect(html).toContain(`至少 ${MIN_PASSWORD_LENGTH} 个字符`);
  });

  it('建库 + 建 app 后 users 表为空（没有任何默认账号）', () => {
    const e = env();
    const n = (e.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    expect(n).toBe(0);
    expect(hasAdmin(e.db)).toBe(false);
  });

  it('startServer 启动空库也不建号', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xiuno2-start-'));
    let running: RunningServer | undefined;
    try {
      running = startServer({ dataDir: dir, port: 0 });
      const db = createDb({ path: join(dir, 'xiuno2.db') });
      ensureAdminSchema(db);
      try {
        const n = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
        expect(n).toBe(0);
      } finally {
        db.close();
      }
    } finally {
      await running?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('短口令被服务端拒绝（400，且不建号）', async () => {
    const e = env();
    const client = new TestClient(e);
    const csrf = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: csrf,
      username: 'boss',
      email: 'boss@example.com',
      password: 'abc',
      password2: 'abc',
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(`至少 ${MIN_PASSWORD_LENGTH} 个字符`);
    const n = (e.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    expect(n).toBe(0);
  });

  it('两次密码不一致被拒', async () => {
    const e = env();
    const client = new TestClient(e);
    const csrf = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: csrf,
      username: 'boss',
      email: 'boss@example.com',
      password: 'Str0ng-Pass!23',
      password2: 'Str0ng-Pass!24',
    });
    expect(res.status).toBe(400);
  });

  it('合规口令创建成功并登录（302 /admin），随后 /admin/setup 永久 409', async () => {
    const e = env();
    const client = new TestClient(e);
    const csrf = await client.primeCsrf('/admin/setup');
    const ok = await client.post('/admin/setup', {
      _csrf: csrf,
      username: 'boss',
      email: 'boss@example.com',
      password: 'Str0ng-Pass!23',
      password2: 'Str0ng-Pass!23',
    });
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')).toBe('/admin');
    expect(hasAdmin(e.db)).toBe(true);

    const again = await new TestClient(e).get('/admin/setup');
    expect(again.status).toBe(409);
  });
});
