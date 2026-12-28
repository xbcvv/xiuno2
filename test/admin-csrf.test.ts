import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CSRF_COOKIE, TestClient, insertAdmin, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 已登录 + 已拿 CSRF token 的客户端 */
async function loggedInClient(): Promise<{ client: TestClient; token: string }> {
  const { client } = await setupFirstAdmin(env);
  const token = await client.primeCsrf('/admin');
  return { client, token };
}

describe('后台 CSRF 防护（double-submit cookie）', () => {
  it('GET 页面设置 xiuno2_csrf cookie（非 httpOnly、SameSite=Lax）且页面含同值隐藏字段', async () => {
    // v1.0.31：空库访问 /admin/login 会跳 /admin/setup，先建个管理员再验登录页
    insertAdmin(env.db);
    const client = new TestClient(env);
    const res = await client.get('/admin/login');
    expect(res.status).toBe(200);

    const setCookie = res.headers.getSetCookie().join(' | ');
    expect(setCookie).toContain(`${CSRF_COOKIE}=`);
    expect(setCookie).toContain('SameSite=Lax');
    // httpOnly:false —— 允许页面读，属 double-submit 设计
    expect(setCookie.toLowerCase()).not.toContain('httponly');

    const token = client.getCookie(CSRF_COOKIE);
    expect(token).toMatch(/^[0-9a-f]{32,}$/);
    const body = await res.text();
    expect(body).toContain(`name="_csrf" value="${token}"`);
  });

  it('POST 完全不带 CSRF 字段 → 403，写操作不生效', async () => {
    const { client } = await loggedInClient();
    const res = await client.post('/admin/settings', { 'site.name': '未授权站点' });
    expect(res.status).toBe(403);
    const stored = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as
      | { value: string }
      | undefined;
    expect(stored?.value).not.toBe('未授权站点');
  });

  it('表单字段缺失但 cookie 存在 → 403', async () => {
    const { client } = await loggedInClient();
    const res = await client.post('/admin/links', {
      slot: 'header',
      title: '无 token',
      url: 'https://example.com',
      icon: '',
      sort: '1',
    });
    expect(res.status).toBe(403);
    const count = env.db.prepare("SELECT COUNT(*) AS n FROM links WHERE title = '无 token'").get() as { n: number };
    expect(count.n).toBe(0);
  });

  it('cookie 与字段不符 → 403', async () => {
    const { client } = await loggedInClient();
    const res = await client.post('/admin/settings', {
      _csrf: 'a'.repeat(64),
      'site.name': '不匹配',
    });
    expect(res.status).toBe(403);
    const stored = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as
      | { value: string }
      | undefined;
    expect(stored?.value).not.toBe('不匹配');
  });

  it('没有 cookie 但字段有值 → 403', async () => {
    const { client, token } = await loggedInClient();
    // 只清 CSRF cookie，保留会话：验证「字段有值但 cookie 缺失」仍被拒
    client.clearCookie(CSRF_COOKIE);
    const res = await client.post('/admin/settings', { _csrf: token, 'site.name': '只剩字段' });
    expect(res.status).toBe(403);
  });

  it('token 正确 → 写操作生效（设置保存 302）', async () => {
    const { client, token } = await loggedInClient();
    const res = await client.post('/admin/settings', {
      _csrf: token,
      'site.name': 'CSRF 通过站点',
      'site.description': 'ok',
      'site.keywords': 'a,b',
      'site.icp': '',
      'site.footer': '',
      'read.guestRead': '1',
      'read.guestReply': '0',
      'read.minCredits': '0',
      'highlight.enable': '1',
      'highlight.guest': '1',
      'highlight.style': '',
      'post.info.enable': '1',
      'post.info.showMobile': '1',
      'post.info.showRegTime': '0',
      'shortcode.rules': '[]',
      'friendlink.conf': '',
      'attach.maxSize': '10',
      'attach.allowedExt': '["png"]',
      'post.minLength': '1',
      'post.maxLength': '20000',
      'post.interval': '30',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/admin/settings?saved=');

    const stored = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as
      | { value: string }
      | undefined;
    expect(stored?.value).toBe('CSRF 通过站点');
  });

  it('上传接口同样要求 CSRF：缺 token 的 multipart → 403', async () => {
    const { client } = await loggedInClient();
    const res = await client.postFile(
      '/admin/links/upload-icon',
      { slot: 'header' },
      { field: 'icon', name: 'x.png', type: 'image/png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]) },
    );
    expect(res.status).toBe(403);
  });

  it('登录接口自身也要求 CSRF：无 token 的登录 POST → 403', async () => {
    const client = new TestClient(env);
    const res = await client.post('/admin/login', { username: 'admin', password: 'admin-pass-123' });
    expect(res.status).toBe(403);
  });

  it('CSRF cookie 是本次会话新发的随机值（两次 GET 不共用 token 也不复用旧 cookie）', async () => {
    insertAdmin(env.db, { username: 'boss', email: 'boss@example.com' });
    const a = new TestClient(env);
    const b = new TestClient(env);
    await a.get('/admin/login');
    await b.get('/admin/login');
    expect(a.getCookie(CSRF_COOKIE)).toMatch(/^[0-9a-f]{64}$/);
    expect(b.getCookie(CSRF_COOKIE)).toMatch(/^[0-9a-f]{64}$/);
    expect(a.getCookie(CSRF_COOKIE)).not.toBe(b.getCookie(CSRF_COOKIE));
  });

  it('CSRF cookie 已存在时复用（不每次刷新换 token）', async () => {
    const client = new TestClient(env);
    await client.get('/admin/login');
    const first = client.getCookie(CSRF_COOKIE);
    await client.get('/admin/login');
    expect(client.getCookie(CSRF_COOKIE)).toBe(first);
  });

  it('GET 请求不做 CSRF 校验（只读接口无副作用）', async () => {
    const { client } = await loggedInClient();
    const res = await client.get('/admin/settings');
    expect(res.status).toBe(200);
  });
});
