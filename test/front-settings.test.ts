/**
 * 前台接入后台设置（TASK-XIUNO2-005 A / F 节）。
 *
 * 覆盖：改设置后前台立即生效（无缓存）、站点名兜底、ICP/页脚为空不渲染、
 * description/keywords meta、标题高亮 class 与颜色白名单。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { makeEnv, setupFirstAdmin, TestClient, type TestEnv } from './admin-helpers.js';
import { writeSetting } from '../src/settings.js';
import { DEFAULT_SITE_NAME } from '../src/views/layout.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function env(): TestEnv {
  const e = makeEnv();
  cleanups.push(e.cleanup);
  return e;
}

/** 插一个版块 + 一条主题（可选高亮标记） */
function seedThread(e: TestEnv, options: { subject?: string; hlight?: string } = {}): void {
  const subject = options.subject ?? '帖子标题甲';
  e.db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
  e.db
    .prepare(
      'INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, hlight) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(10, 1, 1, subject, 1700000000, 1700000000, options.hlight ?? '');
  e.db
    .prepare('INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(100, 10, 1, 1, 1700000000, 0, '<p>正文</p>');
}

describe('A. 站点设置接入前台', () => {
  it('后台 POST 改 site.name 后首页 title 与 brand 立即变化（无缓存）', async () => {
    const e = env();
    seedThread(e);
    const { client } = await setupFirstAdmin(e);
    const anon = new TestClient(e);

    const csrf = await client.primeCsrf('/admin/settings');
    const first = await client.post('/admin/settings', {
      _csrf: csrf,
      'site.name': '改名测试站',
      'read.guestRead': '1',
      'highlight.enable': '1',
    });
    expect(first.status).toBe(302);

    let body = await (await anon.get('/')).text();
    // 首页 title 只有站名（与旧站一致），品牌位是 logo 图 + alt
    expect(body).toContain('<title>改名测试站</title>');
    expect(body).toMatch(/class="navbar-brand[^"]*"[^>]*>\s*<img[^>]*alt="改名测试站"/);

    // 再改一次：不重启、不刷新进程，下一个请求立即反映新值
    const csrf2 = await client.primeCsrf('/admin/settings');
    const second = await client.post('/admin/settings', {
      _csrf: csrf2,
      'site.name': '第二站',
      'read.guestRead': '1',
      'highlight.enable': '1',
    });
    expect(second.status).toBe(302);

    body = await (await anon.get('/')).text();
    expect(body).toContain('<title>第二站</title>');
    expect(body).toMatch(/class="navbar-brand[^"]*"[^>]*>\s*<img[^>]*alt="第二站"/);
    expect(body).not.toContain('改名测试站');
  });

  it('site.name 为空时回落 xiuno2（title / brand / 页脚）', async () => {
    const e = env();
    writeSetting(e.db, 'site.name', '');

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).toContain(`<title>${DEFAULT_SITE_NAME}</title>`);
    expect(body).toMatch(/class="navbar-brand[^"]*"[^>]*>\s*<img[^>]*alt="xiuno2"/);
    expect(body).toContain(`<span>${DEFAULT_SITE_NAME}</span>`);
  });

  it('site.icp / site.footer 为空时不渲染，设置后渲染，再清空后消失', async () => {
    const e = env();
    writeSetting(e.db, 'site.icp', '');
    writeSetting(e.db, 'site.footer', '');
    const anon = new TestClient(e);

    let body = await (await anon.get('/')).text();
    expect(body).not.toContain('备案号');
    expect(body).not.toContain('自定义页脚文本');

    writeSetting(e.db, 'site.icp', '京ICP备12345678号-1');
    writeSetting(e.db, 'site.footer', '自定义页脚文本');
    body = await (await anon.get('/')).text();
    expect(body).toContain('京ICP备12345678号-1');
    expect(body).toContain('自定义页脚文本');

    writeSetting(e.db, 'site.icp', '');
    writeSetting(e.db, 'site.footer', '');
    body = await (await anon.get('/')).text();
    expect(body).not.toContain('京ICP备12345678号-1');
    expect(body).not.toContain('自定义页脚文本');
  });

  it('site.description / site.keywords 进首页 meta', async () => {
    const e = env();
    writeSetting(e.db, 'site.description', '这是站点描述');
    writeSetting(e.db, 'site.keywords', '论坛,测试');

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).toMatch(/<meta name="description" content="这是站点描述"\s*\/?>/);
    expect(body).toMatch(/<meta name="keywords" content="论坛,测试"\s*\/?>/);
  });

  it('帖子页 meta description 用帖子标题而非站点描述', async () => {
    const e = env();
    seedThread(e, { subject: '帖子标题乙' });
    writeSetting(e.db, 'site.description', '站点级描述');

    const body = await (await new TestClient(e).get('/t/10')).text();
    expect(body).toMatch(/<meta name="description" content="帖子标题乙"\s*\/?>/);
    expect(body).not.toContain('content="站点级描述"');
  });

  it('设置值里的 HTML 被 JSX 转义（不产生可执行标签）', async () => {
    const e = env();
    writeSetting(e.db, 'site.name', '<b>站点</b>');
    writeSetting(e.db, 'site.footer', '<script>alert(1)</script>');

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).not.toContain('<b>站点</b>');
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;b&gt;站点&lt;/b&gt;');
  });
});

describe('F. 精华 / 高亮展示', () => {
  it('hlight 存颜色且 highlight.enable=1：标题加 class="hl"，CSS 用白名单颜色', async () => {
    const e = env();
    // v1.0.20 起 threads.hlight 存的是 #RRGGBB 颜色（旧插件存档位数字 '1'–'5'）
    seedThread(e, { subject: '高亮标题', hlight: '#ff0000' });
    writeSetting(e.db, 'highlight.enable', '1');
    writeSetting(e.db, 'highlight.style', '#ff0000');

    const anon = new TestClient(e);
    const listBody = await (await anon.get('/f/1')).text();
    expect(listBody).toContain('class="hl"');
    expect(listBody).toContain('.hl{color:#ff0000}');

    const threadBody = await (await anon.get('/t/10')).text();
    expect(threadBody).toContain('class="hl"');
  });

  it('highlight.style 非法值被忽略（不拼进样式表）', async () => {
    const e = env();
    seedThread(e, { subject: '高亮标题', hlight: '1' });
    writeSetting(e.db, 'highlight.enable', '1');
    writeSetting(e.db, 'highlight.style', 'red;}body{display:none');

    const body = await (await new TestClient(e).get('/f/1')).text();
    expect(body).not.toContain('display:none');
    expect(body).not.toContain('.hl{color:');
  });

  it('highlight.enable=false 时不渲染任何高亮', async () => {
    const e = env();
    seedThread(e, { subject: '高亮标题', hlight: '1' });
    writeSetting(e.db, 'highlight.enable', '0');
    writeSetting(e.db, 'highlight.style', '#ff0000');

    const body = await (await new TestClient(e).get('/f/1')).text();
    expect(body).not.toContain('class="hl"');
    expect(body).not.toContain('.hl{color:');
  });

  it('未设 hlight 的帖子不加 hl class；精华徽标正常展示', async () => {
    const e = env();
    seedThread(e, { subject: '普通标题' });
    e.db.prepare('UPDATE threads SET digest = 1 WHERE tid = ?').run(10);
    writeSetting(e.db, 'highlight.enable', '1');

    const body = await (await new TestClient(e).get('/f/1')).text();
    expect(body).toContain('精华');
    expect(body).not.toContain('class="hl"');
  });
});
