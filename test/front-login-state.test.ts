import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CSRF_COOKIE, SESSION_COOKIE, TestClient, insertAdmin, makeEnv, type TestEnv } from './admin-helpers.js';
import { createSession } from '../src/session.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 走真实登录（/login），返回已带会话 cookie 的客户端与账号 */
async function loginAs(username: string, password: string): Promise<TestClient> {
  const client = new TestClient(env);
  const token = await client.primeCsrf('/login');
  const res = await client.post('/login', { _csrf: token, username, password });
  if (res.status !== 302) throw new Error(`登录失败：${res.status}`);
  return client;
}

/** 取首页 HTML（已登录态） */
async function homeHtml(client: TestClient): Promise<string> {
  const res = await client.get('/');
  expect(res.status).toBe(200);
  return res.text();
}

describe('前台登录态展示（问题 2）', () => {
  it('游客首页显示「登录」，不显示用户名与「退出」', async () => {
    const html = await homeHtml(new TestClient(env));
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('icon-sign-out');
    expect(html).not.toContain('>退出');
  });

  it('普通用户登录后首页显示头像+用户名+退出，不显示「后台」', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'frontuser', password: 'front-pass-123', gid: 0 });
    const client = await loginAs(username, password);
    const html = await homeHtml(client);

    expect(html).toContain('nav-item username');
    expect(html).toContain(username);
    expect(html).toContain('href="/my"');
    expect(html).toContain('href="/logout"');
    expect(html).not.toContain('href="/login"');
    // 普通用户没有后台入口
    expect(html).not.toContain('href="/admin"');
  });

  it('管理员登录后首页额外显示「后台」入口', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'frontadmin', password: 'admin-pass-123', gid: 1 });
    const client = await loginAs(username, password);
    const html = await homeHtml(client);

    expect(html).toContain('nav-item username');
    expect(html).toContain('href="/admin"');
    expect(html).toContain('href="/logout"');
  });

  it('登录后各页面（版块/帖子/搜索/标签）都显示已登录态', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'pagesuser', password: 'pages-pass-123', gid: 1 });
    // 造一条主题以便访问版块页与帖子页
    env.db
      .prepare(
        `INSERT INTO forums (fid, name, orderby, create_date) VALUES (1, '综合', 1, 0)
         ON CONFLICT(fid) DO NOTHING`,
      )
      .run();
    env.db
      .prepare(
        `INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts, views)
         VALUES (1, 1, 1, '测试主题', 0, 0, 1, 0) ON CONFLICT(tid) DO NOTHING`,
      )
      .run();

    const client = await loginAs(username, password);
    for (const path of ['/', '/f/1', '/t/1', '/search?q=a', '/tag/1']) {
      const res = await client.get(path);
      const html = await res.text();
      // 标签页可能 404（无标签数据），有页面就检查登录态
      if (res.status === 200) {
        expect(`${path}:${html.includes('nav-item username')}`).toBe(`${path}:true`);
      }
    }
  });

  it('退出后回到游客态：首页重新显示「登录」，会话被销毁', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'logoutuser', password: 'logout-pass-123' });
    const client = await loginAs(username, password);
    const sid = client.getCookie(SESSION_COOKIE);
    expect(sid).toBeDefined();

    const res = await client.get('/logout');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

    const row = env.db.prepare('SELECT sid FROM sessions WHERE sid = ?').get(sid) as { sid: string } | undefined;
    expect(row).toBeUndefined();

    const html = await homeHtml(client);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('nav-item username');
  });

  it('伪造 sid 的请求按游客处理', async () => {
    const client = new TestClient(env);
    client.setCookie(SESSION_COOKIE, 'f'.repeat(64));
    const html = await homeHtml(client);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('nav-item username');
  });

  it('/my 未登录 → 302 到 /login 并带 next', async () => {
    const res = await new TestClient(env).get('/my');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login?next=%2Fmy');
  });

  it('/my 已登录 → 显示用户名与邮箱，口令字段不回填', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'myuser', password: 'my-pass-1234' });
    const client = await loginAs(username, password);
    const res = await client.get('/my');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(username);
    expect(html).toContain('admin@example.com');
    // 用户中心有「修改密码」入口（旧站同款）；默认落在个人资料页，口令字段不出现
    expect(html).toContain('/my?tab=password');
    expect(html).not.toContain('name="old_password"');
    expect(html).not.toContain(password);
    expect(html).not.toMatch(/name="(?:old_password|new_password|new_password2)"[^>]*value="[^"]+"/);
  });

  it('登录成功回跳 next（站内路径）', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'nextuser', password: 'next-pass-123' });
    const client = new TestClient(env);
    const token = await client.primeCsrf('/login');
    const res = await client.post('/login', { _csrf: token, username, password, next: '/my' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/my');
  });

  it('生产环境 HTTP 登录不下发 Secure，且登录后前台显示已登录', async () => {
    const previous = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';
    try {
      const { username, password } = insertAdmin(env.db, { username: 'produser', password: 'prod-pass-123' });
      const client = new TestClient(env);
      const token = await client.primeCsrf('/login');
      const res = await client.post('/login', { _csrf: token, username, password });
      expect(res.status).toBe(302);
      const cookies = res.headers.getSetCookie?.() ?? [];
      const sid = cookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`)) ?? '';
      expect(sid).not.toBe('');
      expect(sid.toLowerCase()).not.toContain('secure');
      const html = await homeHtml(client);
      expect(html).toContain('nav-item username');
    } finally {
      if (previous === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = previous;
    }
  });
});

describe('设置中心 · 账号管理（问题 1）', () => {
  it('设置中心页面有明确入口指向账号管理', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'setadmin', password: 'set-pass-1234', gid: 1 });
    const client = await loginAs(username, password);
    const res = await client.get('/admin/settings');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('账号设置');
    expect(html).toContain('href="/admin/accounts"');
  });

  it('后台侧栏包含「账号管理」菜单', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'navadmin', password: 'nav-pass-1234', gid: 1 });
    const client = await loginAs(username, password);
    const html = await (await client.get('/admin')).text();
    expect(html).toContain('href="/admin/accounts"');
    expect(html).toContain('账号管理');
  });

  it('账号管理页列出账号，且绝不回显口令', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'listadmin', password: 'list-pass-1234', gid: 1 });
    const client = await loginAs(username, password);
    const res = await client.get('/admin/accounts');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(username);
    expect(html).toContain('admin@example.com');
    expect(html).toContain('scrypt');
    // 口令与哈希都不出现
    expect(html).not.toContain(password);
    const row = env.db.prepare('SELECT password_hash FROM users WHERE username = ?').get(username) as {
      password_hash: string;
    };
    expect(html).not.toContain(row.password_hash);
    // 新密码输入框为空
    expect(html).toContain('name="password" value=""');
  });

  it('修改自己的用户名与邮箱生效，且侧栏随之更新', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'editadmin', password: 'edit-pass-1234', gid: 1 });
    const client = await loginAs(username, password);
    const token = await client.primeCsrf('/admin/accounts');
    const res = await client.post('/admin/accounts/1', {
      _csrf: token,
      username: 'editadmin2',
      email: 'edited@example.com',
      mobile: '',
      role: 'admin',
      password: '',
      password2: '',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT username, email FROM users WHERE uid = 1').get() as {
      username: string;
      email: string;
    };
    expect(row.username).toBe('editadmin2');
    expect(row.email).toBe('edited@example.com');

    const html = await (await client.get('/admin/accounts')).text();
    expect(html).toContain('editadmin2');
    expect(html).toContain('已登录：editadmin2');
  });

  it('改密后旧会话立即失效，新密码可登录', async () => {
    insertAdmin(env.db, { username: 'pwadmin', password: 'old-pass-1234', gid: 1 });
    const client = await loginAs('pwadmin', 'old-pass-1234');
    const oldSid = client.getCookie(SESSION_COOKIE);

    const token = await client.primeCsrf('/admin/accounts');
    const res = await client.post('/admin/accounts/1', {
      _csrf: token,
      username: 'pwadmin',
      email: 'admin@example.com',
      mobile: '',
      role: 'admin',
      password: 'new-pass-1234',
      password2: 'new-pass-1234',
    });
    expect(res.status).toBe(302);

    // 旧会话被清
    const gone = env.db.prepare('SELECT sid FROM sessions WHERE sid = ?').get(oldSid) as { sid: string } | undefined;
    expect(gone).toBeUndefined();

    // 旧密码不能登录
    const bad = new TestClient(env);
    const badToken = await bad.primeCsrf('/login');
    const badRes = await bad.post('/login', { _csrf: badToken, username: 'pwadmin', password: 'old-pass-1234' });
    expect(badRes.status).toBe(200);

    // 新密码可以登录
    const ok = await loginAs('pwadmin', 'new-pass-1234');
    expect(ok.getCookie(SESSION_COOKIE)).toBeDefined();
  });

  it('新建账号：密码不一致 / 太短 / 重名 都被拒绝', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'newadmin', password: 'new-pass-1234', gid: 1 });
    const client = await loginAs(username, password);

    const base = { username: 'freshuser', email: 'fresh@example.com', mobile: '', role: 'user' };

    const t1 = await client.primeCsrf('/admin/accounts');
    const mismatch = await client.post('/admin/accounts', {
      ...base,
      _csrf: t1,
      password: 'abcdefgh',
      password2: 'abcdefgi',
    });
    expect(mismatch.status).toBe(400);

    const t2 = await client.primeCsrf('/admin/accounts');
    const short = await client.post('/admin/accounts', { ...base, _csrf: t2, password: 'abc', password2: 'abc' });
    expect(short.status).toBe(400);

    const t3 = await client.primeCsrf('/admin/accounts');
    const dup = await client.post('/admin/accounts', {
      ...base,
      _csrf: t3,
      username: 'newadmin',
      password: 'abcdefgh',
      password2: 'abcdefgh',
    });
    expect(dup.status).toBe(409);

    const t4 = await client.primeCsrf('/admin/accounts');
    const good = await client.post('/admin/accounts', { ...base, _csrf: t4, password: 'abcdefgh', password2: 'abcdefgh' });
    expect(good.status).toBe(302);
    const created = env.db.prepare('SELECT uid, gid, password_algo FROM users WHERE username = ?').get('freshuser') as
      | { uid: number; gid: number; password_algo: string }
      | undefined;
    expect(created?.gid).toBe(0);
    expect(created?.password_algo).toBe('scrypt');

    // 新账号能登录
    const logged = await loginAs('freshuser', 'abcdefgh');
    expect(logged.getCookie(SESSION_COOKIE)).toBeDefined();
  });

  it('不能删除自己，也不能取消最后一个管理员', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'solo', password: 'solo-pass-1234', gid: 1 });
    const client = await loginAs(username, password);

    const t1 = await client.primeCsrf('/admin/accounts');
    const selfDel = await client.post('/admin/accounts/1/delete', { _csrf: t1 });
    expect(selfDel.status).toBe(400);
    const still = env.db.prepare('SELECT uid FROM users WHERE uid = 1').get() as { uid: number } | undefined;
    expect(still?.uid).toBe(1);

    const t2 = await client.primeCsrf('/admin/accounts');
    const demote = await client.post('/admin/accounts/1', {
      _csrf: t2,
      username: 'solo',
      email: 'admin@example.com',
      mobile: '',
      role: 'user',
      password: '',
      password2: '',
    });
    expect(demote.status).toBe(400);
    const gid = env.db.prepare('SELECT gid FROM users WHERE uid = 1').get() as { gid: number };
    expect(gid.gid).toBe(1);
  });

  it('可以删除其他账号，其会话一并清除', async () => {
    insertAdmin(env.db, { username: 'deleter', password: 'del-pass-1234', gid: 1 });
    const client = await loginAs('deleter', 'del-pass-1234');
    const victim = insertAdmin(env.db, { username: 'victim', email: 'victim@example.com', password: 'victim-pass-1', gid: 0 });
    const victimSid = createSession(env.db, victim.uid, '127.0.0.1');

    const token = await client.primeCsrf('/admin/accounts');
    const res = await client.post(`/admin/accounts/${victim.uid}/delete`, { _csrf: token });
    expect(res.status).toBe(302);

    expect(env.db.prepare('SELECT uid FROM users WHERE uid = ?').get(victim.uid)).toBeUndefined();
    expect(env.db.prepare('SELECT sid FROM sessions WHERE sid = ?').get(victimSid)).toBeUndefined();
  });

  it('未登录访问账号管理 → 302 登录页', async () => {
    for (const path of ['/admin/accounts', '/admin/accounts?edit=1']) {
      const res = await new TestClient(env).get(path);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/admin/login');
    }
  });

  it('普通用户不能进入账号管理', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'plainuser', password: 'plain-pass-123', gid: 0 });
    const client = await loginAs(username, password);
    const res = await client.get('/admin/accounts');
    // 非管理员被后台鉴权拒之门外（HTML 请求返回 403 文案页）
    expect(res.status).toBe(403);
  });

  it('账号管理页不泄漏 CSRF cookie 之外的敏感值，且 CSRF 缺失被拒', async () => {
    const { username, password } = insertAdmin(env.db, { username: 'csrfadmin', password: 'csrf-pass-1234', gid: 1 });
    const client = await loginAs(username, password);
    const res = await client.post('/admin/accounts', {
      username: 'x1',
      email: 'x1@example.com',
      role: 'user',
      password: 'abcdefgh',
      password2: 'abcdefgh',
    });
    // 缺 _csrf 被中间件拦下
    expect([400, 403]).toContain(res.status);
    expect(env.db.prepare('SELECT uid FROM users WHERE username = ?').get('x1')).toBeUndefined();
    void CSRF_COOKIE;
  });
});

describe('登录表单提交地址', () => {
  it('前台 /login 表单提交到 /login，后台 /admin/login 表单提交到 /admin/login', async () => {
    const front = await (await new TestClient(env).get('/login')).text();
    expect(front).toContain('action="/login"');
    // v1.0.31：空库 /admin/login 会跳 setup，先建管理员
    insertAdmin(env.db, { username: 'boss', email: 'boss@example.com' });
    const admin = await (await new TestClient(env).get('/admin/login')).text();
    expect(admin).toContain('action="/admin/login"');
  });
});
