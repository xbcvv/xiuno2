/**
 * 前台阅读权限（TASK-XIUNO2-005 B 节）。
 *
 * 覆盖：guestRead 拦截游客并带 next、已登录放行、minCredits 拦截与放行、
 * 管理员豁免、登录回跳 next 白名单（只允许站内相对路径）。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { makeEnv, insertAdmin, TestClient, type TestEnv } from './admin-helpers.js';
import { writeSetting } from '../src/settings.js';
import { sanitizeNextPath } from '../src/access.js';
import { CREDITS_DENIED_TEXT } from '../src/routes/shared.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function env(): TestEnv {
  const e = makeEnv();
  cleanups.push(e.cleanup);
  return e;
}

function seed(e: TestEnv): void {
  e.db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
  e.db
    .prepare('INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (?, ?, ?, ?, ?, ?)')
    .run(10, 1, 1, '阅读权限测试帖', 1700000000, 1700000000);
  e.db
    .prepare('INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(100, 10, 1, 1, 1700000000, 0, '<p>正文</p>');
}

/** 普通用户（gid=2，非管理员） */
function insertMember(e: TestEnv, credits: number, username = 'member'): number {
  const { uid } = insertAdmin(e.db, { username, email: `${username}@example.com`, gid: 2 });
  e.db.prepare('UPDATE users SET credits = ? WHERE uid = ?').run(credits, uid);
  return uid;
}

describe('read.guestRead', () => {
  it('游客可读（默认）：/、/f/:fid、/t/:tid 均 200', async () => {
    const e = env();
    seed(e);
    const anon = new TestClient(e);
    expect((await anon.get('/')).status).toBe(200);
    expect((await anon.get('/f/1')).status).toBe(200);
    expect((await anon.get('/t/10')).status).toBe(200);
  });

  it('guestRead=false：游客访问 /、/f/:fid、/t/:tid → 302 登录页并带 next', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.guestRead', '0');
    const anon = new TestClient(e);

    const home = await anon.get('/');
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe('/login?next=%2F');

    const forum = await anon.get('/f/1?page=2');
    expect(forum.status).toBe(302);
    expect(forum.headers.get('location')).toBe('/login?next=%2Ff%2F1%3Fpage%3D2');

    const thread = await anon.get('/t/10');
    expect(thread.status).toBe(302);
    expect(thread.headers.get('location')).toBe('/login?next=%2Ft%2F10');
  });

  it('guestRead=false：已登录普通用户与管理员均正常 200', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.guestRead', '0');

    const memberUid = insertMember(e, 0);
    const member = new TestClient(e);
    member.loginAs(memberUid);
    expect((await member.get('/')).status).toBe(200);
    expect((await member.get('/f/1')).status).toBe(200);
    expect((await member.get('/t/10')).status).toBe(200);

    const admin = insertAdmin(e.db, { username: 'boss', email: 'boss@example.com' });
    const adminClient = new TestClient(e);
    adminClient.loginAs(admin.uid);
    expect((await adminClient.get('/')).status).toBe(200);
    expect((await adminClient.get('/t/10')).status).toBe(200);
  });
});

describe('read.minCredits', () => {
  it('积分不足的普通用户 → 403「积分不足」并给返回首页链接', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.minCredits', '10');
    const uid = insertMember(e, 5);
    const client = new TestClient(e);
    client.loginAs(uid);

    for (const path of ['/', '/f/1', '/t/10']) {
      const res = await client.get(path);
      expect(res.status).toBe(403);
      const body = await res.text();
      expect(body).toContain(CREDITS_DENIED_TEXT);
      expect(body).toContain('href="/"');
    }
  });

  it('积分达标（credits == minCredits）→ 200', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.minCredits', '10');
    const uid = insertMember(e, 10);
    const client = new TestClient(e);
    client.loginAs(uid);

    expect((await client.get('/')).status).toBe(200);
    expect((await client.get('/t/10')).status).toBe(200);
  });

  it('管理员不受 minCredits 限制', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.minCredits', '999');
    const admin = insertAdmin(e.db, { username: 'boss', email: 'boss@example.com' });
    const client = new TestClient(e);
    client.loginAs(admin.uid);

    expect((await client.get('/')).status).toBe(200);
    expect((await client.get('/t/10')).status).toBe(200);
  });

  it('游客在要求最低积分时被引导登录（0 积分永远不达标）', async () => {
    const e = env();
    seed(e);
    writeSetting(e.db, 'read.minCredits', '10');
    const anon = new TestClient(e);

    const res = await anon.get('/t/10');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?next=%2Ft%2F10');
  });
});

describe('登录回跳 next 白名单', () => {
  it('sanitizeNextPath：只放行站内相对路径', () => {
    expect(sanitizeNextPath('/t/12')).toBe('/t/12');
    expect(sanitizeNextPath('/f/1?page=2')).toBe('/f/1?page=2');
    expect(sanitizeNextPath('/admin/settings?saved=3')).toBe('/admin/settings?saved=3');

    expect(sanitizeNextPath('//evil.com')).toBe('/admin');
    expect(sanitizeNextPath('///evil.com')).toBe('/admin');
    expect(sanitizeNextPath('\\evil')).toBe('/admin');
    expect(sanitizeNextPath('/\\evil')).toBe('/admin');
    expect(sanitizeNextPath('http://evil.com')).toBe('/admin');
    expect(sanitizeNextPath('https://evil.com/t/1')).toBe('/admin');
    expect(sanitizeNextPath('javascript:alert(1)')).toBe('/admin');
    expect(sanitizeNextPath('t/12')).toBe('/admin');
    expect(sanitizeNextPath('')).toBe('/admin');
    expect(sanitizeNextPath(undefined)).toBe('/admin');
    expect(sanitizeNextPath('/t/12\r\nLocation: //evil.com')).toBe('/admin');
  });

  it('登录页渲染 next 隐藏字段', async () => {
    const e = env();
    // v1.0.31：空库 /admin/login 会跳 /admin/setup，先建管理员
    insertAdmin(e.db, { username: 'boss', email: 'boss@example.com' });
    const client = new TestClient(e);
    const body = await (await client.get('/admin/login?next=%2Ft%2F12')).text();
    expect(body).toContain('name="next"');
    expect(body).toContain('value="/t/12"');
  });

  it('登录成功后回跳 next；非法 next 全部回落到 /admin', async () => {
    const e = env();
    seed(e);
    insertAdmin(e.db, { username: 'admin', email: 'admin@example.com', password: 'admin-pass-123' });

    const good = new TestClient(e);
    const goodToken = await good.primeCsrf('/admin/login?next=%2Ft%2F12');
    const goodRes = await good.post('/admin/login', {
      _csrf: goodToken,
      username: 'admin',
      password: 'admin-pass-123',
      next: '/t/12',
    });
    expect(goodRes.status).toBe(302);
    expect(goodRes.headers.get('location')).toBe('/t/12');

    for (const evil of ['//evil.com', '\\evil', 'http://evil.com', '/\\evil']) {
      const c = new TestClient(e);
      const token = await c.primeCsrf('/admin/login');
      const res = await c.post('/admin/login', {
        _csrf: token,
        username: 'admin',
        password: 'admin-pass-123',
        next: evil,
      });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/admin');
    }
  });

  it('未带 next 的登录仍回落 /admin（兼容原行为）', async () => {
    const e = env();
    insertAdmin(e.db, { username: 'admin', email: 'admin@example.com', password: 'admin-pass-123' });
    const client = new TestClient(e);
    const token = await client.primeCsrf('/admin/login');
    const res = await client.post('/admin/login', { _csrf: token, username: 'admin', password: 'admin-pass-123' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin');
  });
});
