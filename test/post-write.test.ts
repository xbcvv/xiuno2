/**
 * 用户侧写操作：发新帖 / 回帖 / 编辑主题与回复。
 */

import { describe, expect, it } from 'vitest';
import { insertAdmin, makeEnv, setupFirstAdmin, TestClient, type TestEnv } from './admin-helpers.js';
import { seedDefaultSettings, writeSetting } from '../src/settings.js';

function prepareEnv(): TestEnv {
  const env = makeEnv();
  seedDefaultSettings(env.db);
  writeSetting(env.db, 'post.interval', '0');
  env.db.prepare("INSERT INTO forums (fid, name, brief, create_date) VALUES (1, '综合', '', 0)").run();
  return env;
}

async function adminClient(env: TestEnv): Promise<{ client: TestClient; uid: number }> {
  const { client, uid } = await setupFirstAdmin(env);
  return { client, uid };
}

describe('发新帖 / 回帖 / 编辑', () => {
  it('游客访问 /thread-create 跳转登录页', async () => {
    const env = prepareEnv();
    const client = new TestClient(env);
    const res = await client.get('/thread-create');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/login');
  });

  it('GET /thread-create 渲染表单，首页与版块页的发新帖按钮已可用', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    const editor = await client.get('/thread-create');
    expect(editor.status).toBe(200);
    const html = await editor.text();
    expect(html).toContain('发表新帖');
    expect(html).toContain('name="subject"');
    expect(html).toContain('name="message"');

    const home = await (await client.get('/')).text();
    expect(home).toContain('href="/thread-create"');
    expect(home).not.toContain('发帖功能待开放');

    const forum = await (await client.get('/f/1')).text();
    expect(forum).toContain('href="/thread-create?fid=1"');
    expect(forum).not.toContain('发帖功能待开放');
  });

  it('发新帖成功：落库 threads/posts、更新计数并跳转主题页', async () => {
    const env = prepareEnv();
    const { client, uid } = await adminClient(env);
    const token = await client.primeCsrf('/thread-create');

    const res = await client.post('/thread-create', {
      _csrf: token,
      fid: '1',
      subject: '第一帖',
      message: '<p>你好 <b>世界</b></p>',
    });
    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toMatch(/^\/t\/\d+$/);
    const tid = Number(location.split('/').pop());

    const thread = env.db.prepare('SELECT * FROM threads WHERE tid = ?').get(tid) as Record<string, unknown>;
    expect(thread['subject']).toBe('第一帖');
    expect(thread['uid']).toBe(uid);
    expect(thread['posts']).toBe(1);
    expect(thread['firstpid']).toBeGreaterThan(0);

    const post = env.db.prepare('SELECT * FROM posts WHERE tid = ? AND isfirst = 1').get(tid) as Record<string, unknown>;
    expect(post['message']).toBe('<p>你好 <b>世界</b></p>');
    expect(post['doctype']).toBe(0);

    const user = env.db.prepare('SELECT threads, posts FROM users WHERE uid = ?').get(uid) as { threads: number; posts: number };
    expect(user).toEqual({ threads: 1, posts: 1 });

    const page = await (await client.get(`/t/${tid}`)).text();
    expect(page).toContain('第一帖');
    expect(page).toContain('你好');
    expect(page).toContain(`/t/${tid}/edit`);
    expect(page).toContain(`action="/t/${tid}/reply"`);
  });

  it('校验失败回显 400 且不落库（空标题 / 空正文）', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    const token = await client.primeCsrf('/thread-create');

    const emptySubject = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '  ', message: '正文' });
    expect(emptySubject.status).toBe(400);
    expect(await emptySubject.text()).toContain('标题不能为空');

    const emptyMessage = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '标题', message: '   ' });
    expect(emptyMessage.status).toBe(400);
    expect(await emptyMessage.text()).toContain('正文不能为空');

    expect((env.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number }).n).toBe(0);
  });

  it('无 CSRF 的写操作 → 403 且不落库', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    const res = await client.post('/thread-create', { fid: '1', subject: '无 token', message: '正文' });
    expect(res.status).toBe(403);
    expect((env.db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number }).n).toBe(0);
  });

  it('编辑主题：改标题与正文，页面回显更新', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    let token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '旧标题', message: '旧正文' });
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());

    const editPage = await client.get(`/t/${tid}/edit`);
    expect(editPage.status).toBe(200);
    const editHtml = await editPage.text();
    expect(editHtml).toContain('编辑主题');
    expect(editHtml).toContain('value="旧标题"');
    expect(editHtml).toContain('旧正文');

    token = await client.primeCsrf(`/t/${tid}/edit`);
    const saved = await client.post(`/t/${tid}/edit`, {
      _csrf: token,
      subject: '新标题',
      message: '<p>新正文</p>',
    });
    expect(saved.status).toBe(302);
    expect(saved.headers.get('location')).toBe(`/t/${tid}`);

    const thread = env.db.prepare('SELECT subject FROM threads WHERE tid = ?').get(tid) as { subject: string };
    expect(thread.subject).toBe('新标题');
    const post = env.db.prepare('SELECT message FROM posts WHERE tid = ? AND isfirst = 1').get(tid) as { message: string };
    expect(post.message).toBe('<p>新正文</p>');
    expect(await (await client.get(`/t/${tid}`)).text()).toContain('新标题');
  });

  it('回帖成功并更新主题最后回复与计数；可编辑回复', async () => {
    const env = prepareEnv();
    const { client, uid } = await adminClient(env);
    let token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '主题', message: '首帖' });
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());

    token = await client.primeCsrf(`/t/${tid}`);
    const replyRes = await client.post(`/t/${tid}/reply`, { _csrf: token, message: '<p>回复一</p>' });
    expect(replyRes.status).toBe(302);
    expect(replyRes.headers.get('location')).toMatch(new RegExp(`^/t/${tid}#p\\d+$`));
    const pid = Number((replyRes.headers.get('location') ?? '').split('#p')[1]);

    const thread = env.db.prepare('SELECT posts, lastpid, lastuid FROM threads WHERE tid = ?').get(tid) as {
      posts: number;
      lastpid: number;
      lastuid: number;
    };
    expect(thread.posts).toBe(2);
    expect(thread.lastpid).toBe(pid);
    expect(thread.lastuid).toBe(uid);

    const page = await (await client.get(`/t/${tid}`)).text();
    expect(page).toContain('回复一');
    expect(page).toContain(`href="/p/${pid}/edit"`);

    token = await client.primeCsrf(`/p/${pid}/edit`);
    const saved = await client.post(`/p/${pid}/edit`, { _csrf: token, message: '<p>回复一（改）</p>' });
    expect(saved.status).toBe(302);
    expect(saved.headers.get('location')).toBe(`/t/${tid}#p${pid}`);
    const row = env.db.prepare('SELECT message FROM posts WHERE pid = ?').get(pid) as { message: string };
    expect(row.message).toBe('<p>回复一（改）</p>');
  });

  it('非作者非管理员不能编辑别人的主题/回复，但可以回帖', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    let token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '管理员帖', message: '首帖' });
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());
    token = await client.primeCsrf(`/t/${tid}`);
    const adminReply = await client.post(`/t/${tid}/reply`, { _csrf: token, message: '管理员回复' });
    const pid = Number((adminReply.headers.get('location') ?? '').split('#p')[1]);

    const other = insertAdmin(env.db, { username: 'normal', email: 'normal@example.com', password: 'normal-pass-123', gid: 0 });
    const otherClient = new TestClient(env);
    otherClient.loginAs(other.uid);
    let otherToken = await otherClient.primeCsrf(`/t/${tid}`);

    expect((await otherClient.get(`/t/${tid}/edit`)).status).toBe(403);
    expect((await otherClient.get(`/p/${pid}/edit`)).status).toBe(403);
    const otherEdit = await otherClient.post(`/t/${tid}/edit`, { _csrf: otherToken, subject: '篡改', message: '篡改' });
    expect(otherEdit.status).toBe(403);
    const otherReplyEdit = await otherClient.post(`/p/${pid}/edit`, { _csrf: otherToken, message: '篡改' });
    expect(otherReplyEdit.status).toBe(403);

    otherToken = await otherClient.primeCsrf(`/t/${tid}`);
    const reply = await otherClient.post(`/t/${tid}/reply`, { _csrf: otherToken, message: '普通用户回复' });
    expect(reply.status).toBe(302);

    const page = await (await otherClient.get(`/t/${tid}`)).text();
    expect(page).toContain('普通用户回复');
    expect(page).not.toContain(`href="/t/${tid}/edit"`);
  });

  it('关闭的主题禁止回帖', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    let token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '关闭帖', message: '首帖' });
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());
    env.db.prepare('UPDATE threads SET closed = 1 WHERE tid = ?').run(tid);

    token = await client.primeCsrf(`/t/${tid}`);
    const res = await client.post(`/t/${tid}/reply`, { _csrf: token, message: '不能回' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('本帖已关闭');
  });

  it('发帖间隔生效：间隔内二次发帖/回帖被拒', async () => {
    const env = prepareEnv();
    writeSetting(env.db, 'post.interval', '30');
    const { client } = await adminClient(env);
    let token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '首帖', message: '正文' });
    expect(created.status).toBe(302);
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());

    token = await client.primeCsrf('/thread-create');
    const second = await client.post('/thread-create', { _csrf: token, fid: '1', subject: '二帖', message: '正文' });
    expect(second.status).toBe(400);
    expect(await second.text()).toContain('发帖间隔过短');

    token = await client.primeCsrf(`/t/${tid}`);
    const reply = await client.post(`/t/${tid}/reply`, { _csrf: token, message: '太快' });
    expect(reply.status).toBe(400);
    expect(await reply.text()).toContain('发帖间隔过短');
  });

  it('正文中的脚本被 renderMessage 消毒，不原样输出', async () => {
    const env = prepareEnv();
    const { client } = await adminClient(env);
    const token = await client.primeCsrf('/thread-create');
    const created = await client.post('/thread-create', {
      _csrf: token,
      fid: '1',
      subject: 'XSS',
      message: '<p>安全</p><script>alert(1)</script>',
    });
    const tid = Number((created.headers.get('location') ?? '').split('/').pop());
    const html = await (await client.get(`/t/${tid}`)).text();
    expect(html).toContain('安全');
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});
