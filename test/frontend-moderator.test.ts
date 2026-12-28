/**
 * 前台版主能力（v1.0.23）：管理员在列表页批量精华 / 置顶 / 删除，
 * 在主题页删除主题或单条回复。
 *
 * 覆盖三类风险：
 * 1. 权限：普通用户与游客一律 403 / 跳登录，且列表页不出现勾选框与工具栏；
 * 2. 副作用：删主题要连回复、标签关联、计数一起回滚，并删掉附件行；
 * 3. 输入：`tids` 多值解析、上限 200、非法精华 / 置顶档位拒绝，回跳地址白名单。
 */

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeEnv, TestClient, type TestEnv } from './admin-helpers.js';
import { hashPassword } from '../src/auth.js';
import { deleteReply, deleteThread } from '../src/post-write.js';
import { moderatorReturnPath, readTids } from '../src/routes/moderator.js';
import { MODERATOR_MAX_TIDS } from '../src/routes/moderator.js';

let env: TestEnv;

const NOW = 1_700_000_000;

function seed(): void {
  const db = env.db;
  db.prepare(
    'INSERT INTO users (uid, username, email, password_hash, password_algo, gid, create_date, threads, posts, digests, digests_3) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  ).run(1, 'admin', 'admin@example.com', hashPassword('admin-pass-9'), 'scrypt', 1, NOW, 0, 0, 0, 0);
  db.prepare(
    'INSERT INTO users (uid, username, email, password_hash, password_algo, gid, create_date, threads, posts, digests, digests_3) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  ).run(2, 'alice', 'alice@example.com', hashPassword('user-pass-9'), 'scrypt', 6, NOW, 2, 3, 1, 0);
  db.prepare('INSERT INTO forums (fid, name) VALUES (?,?)').run(1, '闲聊');
  db.prepare('INSERT INTO forums (fid, name) VALUES (?,?)').run(2, '技术');
  db.prepare(
    'INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts, views, digest, top, hlight, hlight_bold) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(10, 1, 2, '第一个主题', NOW, NOW + 10, 2, 5, 1, 0, '', 0);
  db.prepare(
    'INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts, views, digest, top, hlight, hlight_bold) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(11, 1, 2, '第二个主题', NOW, NOW, 1, 2, 0, 0, '', 0);
  db.prepare(
    'INSERT INTO posts (pid, tid, uid, isfirst, create_date, message) VALUES (?,?,?,?,?,?)',
  ).run(100, 10, 2, 1, NOW, '首帖正文');
  db.prepare(
    'INSERT INTO posts (pid, tid, uid, isfirst, create_date, message) VALUES (?,?,?,?,?,?)',
  ).run(101, 10, 1, 0, NOW + 10, '管理员的回复');
  db.prepare(
    'INSERT INTO posts (pid, tid, uid, isfirst, create_date, message) VALUES (?,?,?,?,?,?)',
  ).run(110, 11, 2, 1, NOW, '第二个首帖');
  db.prepare('UPDATE threads SET firstpid = 100, lastpid = 101, lastuid = 1 WHERE tid = 10').run();
  db.prepare('UPDATE threads SET firstpid = 110, lastpid = 110, lastuid = 2 WHERE tid = 11').run();
  db.prepare('INSERT INTO tags (tagid, name) VALUES (?,?)').run(1, '标签');
  db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (?,?)').run(10, 1);
}

beforeEach(() => {
  env = makeEnv();
  seed();
});

afterEach(() => {
  env.cleanup();
});

function client(): TestClient {
  return new TestClient(env);
}

/** 页面请求：返回状态码 + 正文（TestClient.get 给的是原生 Response） */
async function page(c: TestClient, path: string): Promise<{ status: number; text: string }> {
  const res = await c.get(path);
  return { status: res.status, text: await res.text() };
}

async function loginAsAdmin(c: TestClient): Promise<void> {
  const token = await c.primeCsrf('/login');
  const res = await c.post('/login', { _csrf: token, username: 'admin', password: 'admin-pass-9' });
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('/');
}

async function loginAsUser(c: TestClient): Promise<void> {
  const token = await c.primeCsrf('/login');
  const res = await c.post('/login', { _csrf: token, username: 'alice', password: 'user-pass-9' });
  expect(res.status).toBe(302);
}

describe('前台版主模式：可见性', () => {
  test('游客首页与版块页没有勾选框和工具栏', async () => {
    const c = client();
    for (const url of ['/', '/f/1']) {
      const html = await page(c, url);
      expect(html.status).toBe(200);
      expect(html.text).not.toContain('name="tids"');
      expect(html.text).not.toContain('thread-mod-bar');
    }
  });

  test('普通用户同样看不到操作入口', async () => {
    const c = client();
    await loginAsUser(c);
    const forum = await page(c, '/f/1');
    expect(forum.status).toBe(200);
    expect(forum.text).not.toContain('name="tids"');
    expect(forum.text).not.toContain('thread-mod-bar');
  });

  test('v1.0.25：管理员在首页与版块页也看不到工具栏、勾选框与行内「管理」', async () => {
    const c = client();
    await loginAsAdmin(c);
    for (const url of ['/', '/f/1']) {
      const html = await page(c, url);
      expect(html.status).toBe(200);
      expect(html.text).not.toContain('name="tids"');
      expect(html.text).not.toContain('thread-mod-bar');
      expect(html.text).not.toContain('thread-mod-modal');
      expect(html.text).not.toContain('data-mod-open');
      expect(html.text).not.toContain('action="/moderator/manage"');
      expect(html.text).not.toContain('formaction="/moderator/delete"');
    }
  });

  test('主题页只有管理员能看到删除主题与删除回复按钮', async () => {
    const guest = client();
    const guestPage = await page(guest, '/t/10');
    expect(guestPage.text).not.toContain('action="/t/10/delete"');
    expect(guestPage.text).not.toContain('action="/p/101/delete"');

    const admin = client();
    await loginAsAdmin(admin);
    const html = await page(admin, '/t/10');
    expect(html.status).toBe(200);
    expect(html.text).toContain('action="/t/10/delete"');
    expect(html.text).toContain('action="/p/101/delete"');
    // 首帖不能单独删：只有主题删除按钮，没有 /p/100/delete
    expect(html.text).not.toContain('action="/p/100/delete"');
  });
});

describe('前台版主模式：批量精华 / 置顶', () => {
  test('管理员设置三级精华 + 全局置顶，并使作者精华计数 +1', async () => {
    const c = client();
    await loginAsAdmin(c);
    const csrf = await c.primeCsrf('/f/1');

    const digestRes = await c.post('/moderator/thread', {
      _csrf: csrf,
      op: 'digest',
      tids: '11',
      digest: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(digestRes.status).toBe(302);
    expect(digestRes.headers.get('location')).toBe('/f/1?notice=digest');

    const topRes = await c.post('/moderator/thread', {
      _csrf: csrf,
      op: 'top',
      tids: '11',
      top: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(topRes.status).toBe(302);
    expect(topRes.headers.get('location')).toBe('/f/1?notice=top');

    const row = env.db.prepare('SELECT digest, top FROM threads WHERE tid = 11').get() as {
      digest: number;
      top: number;
    };
    expect(row).toEqual({ digest: 3, top: 3 });
    const alice = env.db.prepare('SELECT digests, digests_3 FROM users WHERE uid = 2').get() as {
      digests: number;
      digests_3: number;
    };
    expect(alice).toEqual({ digests: 2, digests_3: 1 });
  });

  test('点「精华」不会顺带把已有置顶清成 0（同表单多下拉的经典坑）', async () => {
    env.db.prepare('UPDATE threads SET top = 3 WHERE tid = 11').run();
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/thread', {
      _csrf: await c.primeCsrf('/f/1'),
      op: 'digest',
      tids: '11',
      digest: '1',
      // 表单里置顶下拉的默认值（0）也会一起提交，必须被忽略
      top: '0',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT digest, top FROM threads WHERE tid = 11').get() as {
      digest: number;
      top: number;
    };
    expect(row).toEqual({ digest: 1, top: 3 });
  });

  test('普通用户提交批量接口被拒，数据不变', async () => {
    const c = client();
    await loginAsUser(c);
    const res = await c.post('/moderator/thread', {
      _csrf: await c.primeCsrf('/f/1'),
      op: 'top',
      tids: '11',
      top: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(403);
    const row = env.db.prepare('SELECT top FROM threads WHERE tid = 11').get() as { top: number };
    expect(row.top).toBe(0);
  });

  test('未登录直接 POST 会被踢回登录页', async () => {
    const c = client();
    const res = await c.post('/moderator/thread', { _csrf: await c.primeCsrf('/'), op: 'top', tids: '11', top: '3' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });

  test('勾选为空与非法档位都返回 400', async () => {
    const c = client();
    await loginAsAdmin(c);
    const csrf = await c.primeCsrf('/f/1');

    const empty = await c.post('/moderator/thread', { _csrf: csrf, op: 'digest', digest: '1', referer: '/f/1', fid: '1' });
    expect(empty.status).toBe(400);

    const badDigest = await c.post('/moderator/thread', {
      _csrf: csrf,
      op: 'digest',
      tids: '11',
      digest: '9',
      referer: '/f/1',
      fid: '1',
    });
    expect(badDigest.status).toBe(400);

    const badTop = await c.post('/moderator/thread', {
      _csrf: csrf,
      op: 'top',
      tids: '11',
      top: '2',
      referer: '/f/1',
      fid: '1',
    });
    expect(badTop.status).toBe(400);

    const noOp = await c.post('/moderator/thread', {
      _csrf: csrf,
      tids: '11',
      top: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(noOp.status).toBe(400);
  });

  test('缺 CSRF 的批量请求被中间件拦下', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/thread', { op: 'top', tids: '11', top: '3' });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('CSRF');
  });
});

describe('前台版主模式：删除', () => {
  test('批量删除主题会清掉回复、标签关联与计数', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/delete', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '10',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/f/1?notice=deleted');

    expect(env.db.prepare('SELECT COUNT(*) AS n FROM threads WHERE tid = 10').get()).toEqual({ n: 0 });
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM posts WHERE tid = 10').get()).toEqual({ n: 0 });
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM thread_tags WHERE tid = 10').get()).toEqual({ n: 0 });

    const alice = env.db.prepare('SELECT threads, posts FROM users WHERE uid = 2').get() as {
      threads: number;
      posts: number;
    };
    expect(alice).toEqual({ threads: 1, posts: 2 });
  });

  test('主题页删单条回复：帖子数回滚，最后回复指针回退', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/p/101/delete', { _csrf: await c.primeCsrf('/t/10') });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/t/10?notice=deleted');

    expect(env.db.prepare('SELECT COUNT(*) AS n FROM posts WHERE pid = 101').get()).toEqual({ n: 0 });
    const thread = env.db.prepare('SELECT posts, lastpid FROM threads WHERE tid = 10').get() as {
      posts: number;
      lastpid: number;
    };
    expect(thread).toEqual({ posts: 1, lastpid: 100 });
    const admin = env.db.prepare('SELECT posts FROM users WHERE uid = 1').get() as { posts: number };
    expect(admin.posts).toBe(0);
  });

  test('首帖不能单独删除', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/p/100/delete', { _csrf: await c.primeCsrf('/t/10') });
    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM threads WHERE tid = 10').get()).toEqual({ n: 1 });
  });

  test('普通用户删除主题被拒，主题仍在', async () => {
    const c = client();
    await loginAsUser(c);
    const res = await c.post('/t/10/delete', { _csrf: await c.primeCsrf('/t/10') });
    expect(res.status).toBe(403);
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM threads WHERE tid = 10').get()).toEqual({ n: 1 });
  });

  test('删除主题会删掉磁盘上的附件文件', async () => {
    const filename = '202312/doc.txt';
    mkdirSync(join(env.dataDir, 'upload', 'attach', '202312'), { recursive: true });
    writeFileSync(join(env.dataDir, 'upload', 'attach', filename), 'hello');
    env.db
      .prepare('INSERT INTO attaches (tid, pid, uid, filename, filesize, create_date) VALUES (?,?,?,?,?,?)')
      .run(10, 100, 2, filename, 5, NOW);

    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/delete', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '10',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    expect(existsSync(join(env.dataDir, 'upload', 'attach', filename))).toBe(false);
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM attaches WHERE tid = 10').get()).toEqual({ n: 0 });
  });
});

describe('前台版主模式：关闭与移动', () => {
  test('批量关闭主题后，主题页显示已关闭且拒绝回复', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/close', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '10',
      closed: '1',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/f/1?notice=closed');

    const row = env.db.prepare('SELECT closed FROM threads WHERE tid = 10').get() as { closed: number };
    expect(row.closed).toBe(1);

    const html = await page(c, '/t/10');
    expect(html.text).toContain('本帖已关闭');
    expect(html.text).toContain('打开主题');

    const reply = await c.post('/t/10/reply', {
      _csrf: await c.primeCsrf('/t/10'),
      message: '关闭后还能回吗',
    });
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM posts WHERE tid = 10').get()).toEqual({ n: 2 });
  });

  test('主题页管理员按钮可以把关闭的主题重新打开', async () => {
    env.db.prepare('UPDATE threads SET closed = 1 WHERE tid = 10').run();
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/close', {
      _csrf: await c.primeCsrf('/t/10'),
      tids: '10',
      closed: '0',
      referer: '/t/10',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/t/10?notice=opened');
    const row = env.db.prepare('SELECT closed FROM threads WHERE tid = 10').get() as { closed: number };
    expect(row.closed).toBe(0);
  });

  test('普通用户不能关闭主题', async () => {
    const c = client();
    await loginAsUser(c);
    const res = await c.post('/moderator/close', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '10',
      closed: '1',
      referer: '/f/1',
    });
    expect(res.status).toBe(403);
    const row = env.db.prepare('SELECT closed FROM threads WHERE tid = 10').get() as { closed: number };
    expect(row.closed).toBe(0);
  });

  test('批量移动主题到其它版块', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/move', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '11',
      newfid: '2',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/f/1?notice=moved');
    const row = env.db.prepare('SELECT fid FROM threads WHERE tid = 11').get() as { fid: number };
    expect(row.fid).toBe(2);

    // 移动后原版块列表里不再出现该主题，目标版块能看到
    const oldForum = await page(c, '/f/1');
    expect(oldForum.text).not.toContain('第二个主题');
    const newForum = await page(c, '/f/2');
    expect(newForum.text).toContain('第二个主题');
  });

  test('移动到不存在的版块返回 400，数据不变', async () => {
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/move', {
      _csrf: await c.primeCsrf('/f/1'),
      tids: '11',
      newfid: '999',
      referer: '/f/1',
    });
    expect(res.status).toBe(400);
    const row = env.db.prepare('SELECT fid FROM threads WHERE tid = 11').get() as { fid: number };
    expect(row.fid).toBe(1);
  });

  test('v1.0.25：管理员列表页不再有工具栏（关闭 / 移动 / 删除控件）', async () => {
    const c = client();
    await loginAsAdmin(c);
    const html = await page(c, '/f/1');
    expect(html.text).not.toContain('formaction="/moderator/close"');
    expect(html.text).not.toContain('formaction="/moderator/move"');
    expect(html.text).not.toContain('name="newfid"');
  });

  test('关闭状态在列表中显示「已关闭」徽标', async () => {
    env.db.prepare('UPDATE threads SET closed = 1 WHERE tid = 11').run();
    const c = client();
    const html = await page(c, '/f/1');
    expect(html.text).toContain('thread-closed-badge');
  });
});

describe('前台版主模式：旧库遗留高亮兼容', () => {
  test("hlight = '0'（旧站未高亮）可以被精华/置顶操作，且被归一为空串", async () => {
    env.db.prepare("UPDATE threads SET hlight = '0', hlight_bold = 0 WHERE tid = 11").run();
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/thread', {
      _csrf: await c.primeCsrf('/f/1'),
      op: 'top',
      tids: '11',
      top: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT top, hlight FROM threads WHERE tid = 11').get() as {
      top: number;
      hlight: string;
    };
    expect(row).toEqual({ top: 3, hlight: '' });
  });

  test("hlight = '1'..'5'（旧站高亮档位）原样保留，不被误判成非法颜色", async () => {
    env.db.prepare("UPDATE threads SET hlight = '2' WHERE tid = 11").run();
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/thread', {
      _csrf: await c.primeCsrf('/f/1'),
      op: 'digest',
      tids: '11',
      digest: '1',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT digest, hlight FROM threads WHERE tid = 11').get() as {
      digest: number;
      hlight: string;
    };
    expect(row).toEqual({ digest: 1, hlight: '2' });
  });

  test('非法高亮值仍然被拒绝（不把脏数据写回去）', async () => {
    env.db.prepare("UPDATE threads SET hlight = 'javascript:alert(1)' WHERE tid = 11").run();
    const c = client();
    await loginAsAdmin(c);
    const res = await c.post('/moderator/thread', {
      _csrf: await c.primeCsrf('/f/1'),
      op: 'top',
      tids: '11',
      top: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(400);
  });
});

describe('前台版主模式：纯函数', () => {
  test('readTids 取全部同名多值并去重、过滤非法值', () => {
    expect(readTids('tids=1&tids=2&tids=2&tids=x&tids=-3')).toEqual([1, 2]);
    expect(readTids('')).toEqual([]);
  });

  test('moderatorReturnPath 只接受首页与版块页', () => {
    expect(moderatorReturnPath('/f/3', undefined)).toBe('/f/3');
    expect(moderatorReturnPath('/', 1)).toBe('/');
    expect(moderatorReturnPath(undefined, 1)).toBe('/f/1');
    expect(moderatorReturnPath(undefined, undefined)).toBe('/');
    expect(moderatorReturnPath('https://evil.example/', 2)).toBe('/f/2');
    expect(moderatorReturnPath('/admin', undefined)).toBe('/');
    expect(moderatorReturnPath('/t/10', undefined)).toBe('/t/10');
  });

  test('tids 上限常量被两处复用（批量删除 / 批量精华）', () => {
    expect(MODERATOR_MAX_TIDS).toBe(200);
  });

  test('deleteThread / deleteReply 对非管理员直接拒绝', () => {
    const user = { uid: 1, username: 'admin', isAdmin: false };
    expect(deleteThread(env.db, { user, tid: 10 })).toEqual({ ok: false, error: '只有管理员可以删除主题。' });
    expect(deleteReply(env.db, { user, pid: 101 })).toEqual({ ok: false, error: '只有管理员可以删除回复。' });
  });
});

describe('v1.0.24 管理弹窗', () => {
  /** v1.0.25：列表页不再有行内「管理」，只在主题页有 */
  test('列表页没有「管理」按钮；主题页「管理」带出精华 / 置顶 / 颜色 / 加粗', async () => {
    const c = client();
    await loginAsAdmin(c);
    env.db.prepare('UPDATE threads SET hlight = ?, hlight_bold = 1, digest = 2, top = 3 WHERE tid = 10').run('#0000FF');
    const list = await page(c, '/f/1');
    expect(list.status).toBe(200);
    expect(list.text).not.toContain('data-mod-open');
    expect(list.text).not.toContain('thread-mod-manage');
    const html = await page(c, '/t/10');
    expect(html.status).toBe(200);
    expect(html.text).toContain('data-mod-open');
    expect(html.text).toContain('data-tid="10"');
    expect(html.text).toContain('data-hlight="#0000FF"');
    expect(html.text).toContain('data-bold="1"');
    expect(html.text).toContain('data-digest="2"');
    expect(html.text).toContain('data-top="3"');
  });

  test('游客 / 普通用户看不到弹窗与「管理」按钮', async () => {
    const guest = client();
    const guestHtml = await page(guest, '/f/1');
    expect(guestHtml.text).not.toContain('thread-mod-modal');
    expect(guestHtml.text).not.toContain('action="/moderator/manage"');

    const user = client();
    await loginAsUser(user);
    const userHtml = await page(user, '/f/1');
    expect(userHtml.text).not.toContain('action="/moderator/manage"');
  });

  test('主题页管理员有「管理」按钮与带当前值的弹窗', async () => {
    const c = client();
    await loginAsAdmin(c);
    const html = await page(c, '/t/10');
    expect(html.status).toBe(200);
    expect(html.text).toContain('action="/moderator/manage"');
    expect(html.text).toContain('data-tid="10"');
    // referer 回跳到主题页
    expect(html.text).toContain('name="referer" value="/t/10"');
  });

  test('单条提交：一条请求同时写精华 + 置顶 + 颜色 + 加粗', async () => {
    const c = client();
    await loginAsAdmin(c);
    const csrf = await c.primeCsrf('/f/1');
    const res = await c.post('/moderator/manage', {
      _csrf: csrf,
      tid: '11',
      digest: '2',
      top: '1',
      hlight: '#00aa00',
      hlight_bold: '1',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/f/1?notice=managed');
    const row = env.db.prepare('SELECT digest, top, hlight, hlight_bold FROM threads WHERE tid = 11').get() as {
      digest: number;
      top: number;
      hlight: string;
      hlight_bold: number;
    };
    expect(row).toEqual({ digest: 2, top: 1, hlight: '#00AA00', hlight_bold: 1 });
  });

  test('单条提交：精华计数随 0→非 0 变化', async () => {
    const c = client();
    await loginAsAdmin(c);
    const csrf = await c.primeCsrf('/f/1');
    const before = env.db.prepare('SELECT digests FROM users WHERE uid = 2').get() as { digests: number };
    const res = await c.post('/moderator/manage', {
      _csrf: csrf,
      tid: '11',
      digest: '3',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    const after = env.db.prepare('SELECT digests FROM users WHERE uid = 2').get() as { digests: number };
    expect(after.digests).toBe(before.digests + 1);
  });

  test('批量提交：留空的项保持原值', async () => {
    const c = client();
    await loginAsAdmin(c);
    env.db.prepare('UPDATE threads SET top = 3 WHERE tid = 10').run();
    const csrf = await c.primeCsrf('/f/1');
    const body = new URLSearchParams();
    body.append('_csrf', csrf);
    body.append('tids', '10');
    body.append('tids', '11');
    body.append('hlight', '#FF0000');
    body.append('referer', '/f/1');
    body.append('fid', '1');
    const res = await c.request('/moderator/manage', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/html',
        origin: 'http://localhost',
      },
      body: body.toString(),
    });
    expect(res.status).toBe(302);
    const rows = env.db.prepare('SELECT tid, top, hlight FROM threads WHERE tid IN (10, 11) ORDER BY tid').all() as Array<{
      tid: number;
      top: number;
      hlight: string;
    }>;
    expect(rows.map((r) => r.hlight)).toEqual(['#FF0000', '#FF0000']);
    // tid 10 原有全局置顶保留
    expect(rows[0]!.top).toBe(3);
  });

  test('批量提交：一项都不改回 400', async () => {
    const c = client();
    await loginAsAdmin(c);
    const csrf = await c.primeCsrf('/f/1');
    const res = await c.post('/moderator/manage', {
      _csrf: csrf,
      tids: '10',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(400);
  });

  test('非法置顶值与非法颜色都被拒绝', async () => {
    const c = client();
    await loginAsAdmin(c);
    for (const payload of [
      { tid: '10', top: '2' },
      { tid: '10', hlight: 'red' },
      { tid: '10', digest: '9' },
      { tid: '10', hlight_bold: 'yes' },
    ]) {
      const csrf = await c.primeCsrf('/f/1');
      const res = await c.post('/moderator/manage', { _csrf: csrf, referer: '/f/1', fid: '1', ...payload });
      expect(res.status).toBe(400);
    }
    const row = env.db.prepare('SELECT digest, top, hlight, hlight_bold FROM threads WHERE tid = 10').get() as {
      digest: number;
      top: number;
      hlight: string;
      hlight_bold: number;
    };
    expect(row).toEqual({ digest: 1, top: 0, hlight: '', hlight_bold: 0 });
  });

  test('普通用户与游客调用接口被拒', async () => {
    const user = client();
    await loginAsUser(user);
    const userCsrf = await user.primeCsrf('/f/1');
    const userRes = await user.post('/moderator/manage', { _csrf: userCsrf, tid: '10', digest: '3' });
    expect(userRes.status).toBe(403);

    // 游客：CSRF 中间件先拦（没带 token 一律 403），带 token 走登录跳转
    const guest = client();
    const noCsrf = await guest.post('/moderator/manage', { tid: '10', digest: '3' });
    expect(noCsrf.status).toBe(403);
    const guestCsrf = await guest.primeCsrf('/f/1');
    const guestRes = await guest.post('/moderator/manage', { _csrf: guestCsrf, tid: '10', digest: '3' });
    expect(guestRes.status).toBe(302);
    expect(guestRes.headers.get('location')).toBe('/login');
    expect(env.db.prepare('SELECT digest FROM threads WHERE tid = 10').get()).toEqual({ digest: 1 });
  });

  test('单条「清除」可把标题颜色清空', async () => {
    const c = client();
    await loginAsAdmin(c);
    env.db.prepare("UPDATE threads SET hlight = '#FF0000' WHERE tid = 10").run();
    const csrf = await c.primeCsrf('/f/1');
    const res = await c.post('/moderator/manage', {
      _csrf: csrf,
      tid: '10',
      hlight: '',
      hlight_clear: '1',
      referer: '/f/1',
      fid: '1',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT hlight FROM threads WHERE tid = 10').get() as { hlight: string };
    expect(row.hlight).toBe('');
  });
});
