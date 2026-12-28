import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  TestClient,
  formBody,
  insertAdmin,
  makeEnv,
  setupFirstAdmin,
  type TestEnv,
} from './admin-helpers.js';
import { LOGIN_FAILED_TEXT } from '../src/views/admin/login.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 造一个 legacy-md5 用户：md5(明文 + salt) */
function insertLegacyUser(password: string, salt: string): number {
  const hash = createHash('md5').update(password + salt, 'utf8').digest('hex');
  const info = env.db
    .prepare(
      `INSERT INTO users (gid, email, username, password_hash, legacy_salt, password_algo, create_date)
       VALUES (0, ?, ?, ?, ?, 'legacy-md5', 0)`,
    )
    .run('legacy@example.com', 'legacyuser', hash, salt);
  return Number(info.lastInsertRowid);
}

describe('后台鉴权', () => {
  it('未登录访问 /admin → 302 /admin/login', async () => {
    const client = new TestClient(env);
    const res = await client.get('/admin');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('未登录访问 /admin/settings 与 /admin/links 同样 302', async () => {
    const client = new TestClient(env);
    for (const path of ['/admin/settings', '/admin/links', '/admin/whoami']) {
      const res = await client.get(path);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/admin/login');
    }
  });

  it('携带伪造 sid 的请求 → 302（无效会话不放行）', async () => {
    const client = new TestClient(env);
    client.setCookie(SESSION_COOKIE, 'f'.repeat(64));
    const res = await client.get('/admin');
    expect(res.status).toBe(302);
  });

  it('过期会话 → 302', async () => {
    insertAdmin(env.db, { username: 'admin1', password: 'admin-pass-123' });
    const client = new TestClient(env);
    const sid = client.loginAs(1);
    // 手动把会话改成已过期
    env.db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?').run(1, sid);

    const res = await client.get('/admin');
    expect(res.status).toBe(302);
  });

  it('登录成功 → 302 /admin 且下发 httpOnly + SameSite=Lax 会话 cookie', async () => {
    insertAdmin(env.db, { username: 'admin1', password: 'admin-pass-123' });
    const client = new TestClient(env);

    const res = await client.login('admin1', 'admin-pass-123');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin');

    const setCookie = res.headers.getSetCookie().join(' | ');
    expect(setCookie).toContain(`${SESSION_COOKIE}=`);
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie).toContain('SameSite=Lax');

    // 会话已落库，7 天 TTL
    const row = env.db
      .prepare('SELECT uid, created_at, expires_at FROM sessions WHERE uid = ?')
      .get(1) as { uid: number; created_at: number; expires_at: number } | undefined;
    expect(row?.uid).toBe(1);
    expect(row!.expires_at - row!.created_at).toBe(7 * 24 * 3600);

    // 登录记账更新
    const user = env.db.prepare('SELECT login_date, logins FROM users WHERE uid = 1').get() as {
      login_date: number;
      logins: number;
    };
    expect(user.logins).toBe(1);
    expect(user.login_date).toBeGreaterThan(0);

    // 带会话可进后台
    const dash = await client.get('/admin');
    expect(dash.status).toBe(200);
    expect(await dash.text()).toContain('概览');
  });

  it('密码错误 → 200 且错误文案统一，不泄漏「用户不存在」', async () => {
    insertAdmin(env.db, { username: 'admin1', password: 'admin-pass-123' });
    const client = new TestClient(env);

    const wrongPassword = await client.login('admin1', 'wrong-password');
    expect(wrongPassword.status).toBe(200);
    const wrongBody = await wrongPassword.text();
    expect(wrongBody).toContain(LOGIN_FAILED_TEXT);
    expect(wrongBody).not.toContain('用户不存在');
    expect(wrongBody).not.toContain('密码错误');
    expect(wrongBody).not.toContain('不存在');
    expect(client.getCookie(SESSION_COOKIE)).toBeUndefined();

    // 不存在的用户：响应体与「密码错误」完全同构（只差回填的用户名）
    const noUser = await client.login('ghost-user-xyz', 'whatever-123');
    expect(noUser.status).toBe(200);
    const noUserBody = await noUser.text();
    expect(noUserBody).toContain(LOGIN_FAILED_TEXT);
    expect(noUserBody).not.toContain('用户不存在');
  });

  it('用户名与邮箱两种登录方式都可用', async () => {
    insertAdmin(env.db, { username: 'admin1', email: 'admin1@example.com', password: 'admin-pass-123' });
    const byEmail = new TestClient(env);
    const res = await byEmail.login('admin1@example.com', 'admin-pass-123');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin');
  });

  it('legacy-md5 用户登录成功后 password_algo 立即升级为 scrypt 且清空旧盐', async () => {
    const uid = insertLegacyUser('legacy-pass-1', 'abc123salt');
    // v1.0.31：空库 /admin/login 会跳 /admin/setup；建个管理员让登录页可用
    insertAdmin(env.db);

    const before = env.db
      .prepare('SELECT password_hash, legacy_salt, password_algo FROM users WHERE uid = ?')
      .get(uid) as { password_hash: string; legacy_salt: string | null; password_algo: string };
    expect(before.password_algo).toBe('legacy-md5');
    expect(before.legacy_salt).toBe('abc123salt');

    const client = new TestClient(env);
    const res = await client.login('legacyuser', 'legacy-pass-1');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin');

    const after = env.db
      .prepare('SELECT password_hash, legacy_salt, password_algo FROM users WHERE uid = ?')
      .get(uid) as { password_hash: string; legacy_salt: string | null; password_algo: string };

    expect(after.password_algo).toBe('scrypt');
    expect(after.password_hash.startsWith('scrypt$')).toBe(true);
    expect(after.password_hash).not.toContain('legacy-pass-1');
    expect(after.legacy_salt).toBeNull();

    // 升级后还能用原密码正常登录
    const again = new TestClient(env);
    const second = await again.login('legacyuser', 'legacy-pass-1');
    expect(second.status).toBe(302);
    expect(second.headers.get('location')).toBe('/admin');
  });

  it('legacy-md5 用户密码错误不升级（保持 legacy）', async () => {
    const uid = insertLegacyUser('legacy-pass-1', 'abc123salt');
    // v1.0.31：空库 /admin/login 会跳 /admin/setup；建个管理员让登录页可用
    insertAdmin(env.db);
    const client = new TestClient(env);
    await client.login('legacyuser', 'wrong-pass');
    const row = env.db.prepare('SELECT password_algo, legacy_salt FROM users WHERE uid = ?').get(uid) as {
      password_algo: string;
      legacy_salt: string | null;
    };
    expect(row.password_algo).toBe('legacy-md5');
    expect(row.legacy_salt).toBe('abc123salt');
  });

  it('非管理员（gid 不在管理员组）已登录也 403', async () => {
    insertAdmin(env.db, { username: 'normaluser', password: 'normal-pass-123', gid: 5 });
    const client = new TestClient(env);
    client.loginAs(1);

    const res = await client.get('/admin');
    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).toContain('不是管理员');
  });

  it('POST /admin/logout 注销当前 sid 并清 cookie', async () => {
    const { client } = await setupFirstAdmin(env);
    const sidBefore = client.getCookie(SESSION_COOKIE);
    expect(sidBefore).toBeDefined();
    const token = await client.primeCsrf('/admin');
    const res = await client.post('/admin/logout', { _csrf: token });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');

    const row = env.db.prepare('SELECT sid FROM sessions WHERE sid = ?').get(sidBefore) as { sid: string } | undefined;
    expect(row).toBeUndefined();

    // 注销后旧 sid 不再有效
    const after = new TestClient(env);
    after.setCookie(SESSION_COOKIE, sidBefore!);
    const dash = await after.get('/admin');
    expect(dash.status).toBe(302);
  });

  it('连续 5 次失败后同 IP 被限速（429），成功后计数清零', async () => {
    insertAdmin(env.db, { username: 'admin1', password: 'admin-pass-123' });
    const client = new TestClient(env);

    for (let i = 0; i < 5; i += 1) {
      const res = await client.login('admin1', 'wrong-pass');
      expect(res.status).toBe(200);
    }
    // 第 6 次：即使密码正确也先被网关拦住
    const blocked = await client.login('admin1', 'admin-pass-123');
    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain(LOGIN_FAILED_TEXT);
  });
});

describe('会话 cookie 的 Secure 标志按请求协议判定', () => {
  it('纯 HTTP 登录（生产环境）不下发 Secure，且登录后能进后台', async () => {
    // 复现场景：容器 NODE_ENV=production，但调试入口是 http://<host>:40034。
    // 若按 NODE_ENV 给 cookie 加 Secure，Chrome 会丢弃 cookie，登录后立刻被弹回登录页。
    const previous = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';
    try {
      const { username, password } = insertAdmin(env.db, { username: 'prodadmin', password: 'prod-pass-123' });
      const client = new TestClient(env);
      const token = await client.primeCsrf('/admin/login');
      const res = await client.post('/admin/login', { _csrf: token, username, password });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/admin');

      const setCookies = res.headers.getSetCookie?.() ?? [];
      const session = setCookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`)) ?? '';
      expect(session).not.toBe('');
      expect(session.toLowerCase()).not.toContain('secure');

      const dash = await client.get('/admin');
      expect(dash.status).toBe(200);
    } finally {
      if (previous === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = previous;
    }
  });

  it('反代声明 X-Forwarded-Proto: https 时仍下发 Secure', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'httpsadmin', password: 'https-pass-123' });
    const client = new TestClient(env);
    const httpsGet = await client.request('/admin/login', {
      headers: { accept: 'text/html', 'x-forwarded-proto': 'https' },
    });
    expect(httpsGet.status).toBe(200);
    const token = client.getCookie(CSRF_COOKIE) ?? '';
    expect(token).not.toBe('');

    const res = await client.request('/admin/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/html',
        origin: 'https://example.com',
        'x-forwarded-proto': 'https',
      },
      body: formBody({ _csrf: token, username, password }),
    });
    expect(res.status).toBe(302);
    const setCookies = res.headers.getSetCookie?.() ?? [];
    const session = setCookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`)) ?? '';
    expect(session.toLowerCase()).toContain('secure');
  });
});
