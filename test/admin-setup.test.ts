import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  TestClient,
  insertAdmin,
  makeEnv,
  setupFirstAdmin,
  type TestEnv,
} from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

describe('/admin/setup 首个管理员初始化', () => {
  it('无管理员时 GET 返回 200 且有表单', async () => {
    const res = await env.app.request('/admin/setup', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('初始化管理员');
    expect(body).toContain('name="username"');
    expect(body).toContain('name="password2"');
    expect(body).toContain('_csrf');
  });

  it('创建首个管理员成功：302 /admin + 落库 scrypt + gid=1', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'boss',
      email: 'boss@example.com',
      password: 'boss-pass-99',
      password2: 'boss-pass-99',
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin');

    const row = env.db
      .prepare('SELECT gid, username, email, password_hash, password_algo, legacy_salt FROM users WHERE username = ?')
      .get('boss') as
      | { gid: number; username: string; email: string; password_hash: string; password_algo: string; legacy_salt: string | null }
      | undefined;

    expect(row).toBeDefined();
    expect(row?.gid).toBe(1);
    expect(row?.email).toBe('boss@example.com');
    expect(row?.password_algo).toBe('scrypt');
    expect(row?.legacy_salt).toBeNull();
    expect(row?.password_hash.startsWith('scrypt$')).toBe(true);
    // 明文绝不入 store
    expect(row?.password_hash).not.toContain('boss-pass-99');
    // 建号即登录
    expect(client.getCookie(SESSION_COOKIE)).toBeDefined();
  });

  it('已有管理员后 GET /admin/setup → 409', async () => {
    await setupFirstAdmin(env);
    const res = await env.app.request('/admin/setup', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(409);
    const body = await res.text();
    expect(body).toContain('初始化已关闭');
    expect(body).not.toContain('name="password"');
  });

  it('已有管理员后 POST /admin/setup → 409 且不新增用户', async () => {
    await setupFirstAdmin(env);
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/login');
    const before = (env.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;

    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'intruder',
      email: 'intruder@example.com',
      password: 'intruder-123',
      password2: 'intruder-123',
    });

    expect(res.status).toBe(409);
    const after = (env.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    expect(after).toBe(before);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('intruder')).toBeUndefined();
  });

  it('弱密码（<8 位）被拒绝，返回 400 且不建号', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'weakuser',
      email: 'weak@example.com',
      password: '1234',
      password2: '1234',
    });

    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('至少 8 个字符');
    // 错误页绝不能回显密码
    expect(body).not.toContain('1234');
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('weakuser')).toBeUndefined();
  });

  it('用户名过长（>20）被拒绝', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const longName = 'a'.repeat(21);
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: longName,
      email: 'long@example.com',
      password: 'long-pass-123',
      password2: 'long-pass-123',
    });

    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get(longName)).toBeUndefined();
  });

  it('用户名过短（<3）被拒绝', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'ab',
      email: 'ab@example.com',
      password: 'ab-pass-1234',
      password2: 'ab-pass-1234',
    });
    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('ab')).toBeUndefined();
  });

  it('两次密码不一致被拒绝', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'mismatch',
      email: 'mismatch@example.com',
      password: 'mismatch-123',
      password2: 'mismatch-124',
    });
    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('mismatch')).toBeUndefined();
  });

  it('邮箱非法被拒绝', async () => {
    const client = new TestClient(env);
    const token = await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      _csrf: token,
      username: 'bademail',
      email: 'not-an-email',
      password: 'bademail-123',
      password2: 'bademail-123',
    });
    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('bademail')).toBeUndefined();
  });

  it('未带 CSRF 的 POST 被拒（403），不建号', async () => {
    const client = new TestClient(env);
    await client.primeCsrf('/admin/setup');
    const res = await client.post('/admin/setup', {
      username: 'nocsrf',
      email: 'nocsrf@example.com',
      password: 'nocsrf-123',
      password2: 'nocsrf-123',
    });
    expect(res.status).toBe(403);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('nocsrf')).toBeUndefined();
  });

  it('gid=1 之外的用户不算管理员（setup 仍可用）', async () => {
    insertAdmin(env.db, { username: 'normaluser', gid: 5 });
    const res = await env.app.request('/admin/setup', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
  });

  it('初始化成功后 CSRF cookie 仍存在（后续表单可继续提交）', async () => {
    const client = new TestClient(env);
    await setupFirstAdmin(env);
    const other = new TestClient(env);
    const token = await other.primeCsrf('/admin/login');
    expect(token).toMatch(/^[0-9a-f]{32,}$/);
    expect(other.getCookie(CSRF_COOKIE)).toBe(token);
  });
});
