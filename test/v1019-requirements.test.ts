/**
 * v1.0.19 需求测试（用户 2026-12-26 第二轮反馈，共 3 项，均「参考原 xiuno」）：
 *
 * 1. 后台版块设置补回「版块图标」（旧站 admin 版块列表的 icon 上传，存 `upload/forum/<fid>.png`；
 *    本项目落 `/img/forum/YYYYMM/forum-<rand>.<ext>`，`forums.icon` 存地址，空 = 默认图标）；
 * 2. 前台版块页右侧显示该版块信息（旧站 `forum.htm` 的 `card-forum-info`：`logo-5` 6rem 图标 +
 *    版块名 + 简介 + 主题数/今日帖子/今日主题），不再显示全局站点信息；
 * 3. 标签页（点版块内标签进入）右侧上方显示**该标签所属版块**的版块信息，而不是全局站点信息。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import { normalizeForumIcon, saveForum, listForumsAdmin } from '../src/admin/forums.js';
import { saveSiteImage } from '../src/admin/uploads.js';
import { forumIconUrl, DEFAULT_FORUM_ICON } from '../src/routes/shared.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 1x1 PNG（真实文件头，detectImageExt 认） */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function seedForums(): void {
  env.db
    .prepare("INSERT INTO forums (fid, name, brief, visible, icon) VALUES (1, '实用收藏', '收藏好用的东西', 1, '')")
    .run();
  env.db.prepare("INSERT INTO forums (fid, name, visible, icon) VALUES (2, '办公', 1, '')").run();
}

describe('1) 后台版块设置：版块图标', () => {
  it('白名单只放行 /img/ 站内路径与 http(s) 外链，空值为默认图标', () => {
    expect(normalizeForumIcon('')).toBe('');
    expect(normalizeForumIcon('/img/forum/202612/forum-a.png')).toBe('/img/forum/202612/forum-a.png');
    expect(normalizeForumIcon('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(normalizeForumIcon('http://example.com/a.png')).toBe('http://example.com/a.png');
    // 非法：外协议、协议相对、反斜杠绕过、data:、站外站内路径
    expect(normalizeForumIcon('javascript:alert(1)')).toBeNull();
    expect(normalizeForumIcon('//evil.com/a.png')).toBeNull();
    expect(normalizeForumIcon('/\\evil.com/a.png')).toBeNull();
    expect(normalizeForumIcon('data:image/png;base64,AAAA')).toBeNull();
    expect(normalizeForumIcon('/upload/avatar/1.png')).toBeNull();
    expect(normalizeForumIcon('https://exa mple.com/a.png')).toBeNull();
    expect(normalizeForumIcon('/img/' + 'a'.repeat(400))).toBeNull();
  });

  it('saveForum 落库 icon，非法地址整单拒绝', () => {
    seedForums();
    const base = { name: '办公', brief: '', announcement: '', orderby: 1, visible: true };
    const ok = saveForum(env.db, { ...base, fid: 2, icon: '/img/forum/202612/forum-x.png' });
    expect(ok).toEqual({ ok: true, fid: 2 });
    const row = listForumsAdmin(env.db).find((r) => r.fid === 2);
    expect(row?.icon).toBe('/img/forum/202612/forum-x.png');

    const bad = saveForum(env.db, { ...base, fid: 2, icon: 'javascript:alert(1)' });
    expect(bad.ok).toBe(false);
    // 非法提交不得覆盖已存值
    expect(listForumsAdmin(env.db).find((r) => r.fid === 2)?.icon).toBe('/img/forum/202612/forum-x.png');
  });

  it('新建版块也带 icon；不传时为空串（= 默认图标）', () => {
    seedForums();
    const r1 = saveForum(env.db, {
      name: '新版块',
      brief: '',
      announcement: '',
      orderby: 3,
      visible: true,
      icon: 'https://example.com/icon.png',
    });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      const row = listForumsAdmin(env.db).find((x) => x.fid === r1.fid);
      expect(row?.icon).toBe('https://example.com/icon.png');
    }
    const r2 = saveForum(env.db, { name: '无图标版块', brief: '', announcement: '', orderby: 4, visible: true });
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(listForumsAdmin(env.db).find((x) => x.fid === r2.fid)?.icon).toBe('');
  });

  it('版块图标上传落到 media/forum/，URL 以 /media/forum/ 开头', () => {
    // 第一个参数是 mediaDir（1.0.26 起运营图根目录）
    const saved = saveSiteImage(join(env.dataDir, 'media'), PNG_BYTES, 'forum', new Date(2026, 11, 26));
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.url).toMatch(/^\/media\/forum\/202612\/forum-[0-9a-f]+\.png$/);
      // /media/forum/... → <dataDir>/media/forum/...
      expect(saved.url.startsWith('/media/')).toBe(true);
      expect(existsSync(join(env.dataDir, 'media', saved.url.slice('/media/'.length)))).toBe(true);
    }
  });

  it('后台版块页：弹窗有图标输入/预览/上传按钮，列表有图标列', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums?edit=1')).text();
    expect(html).toContain('id="forum-icon"');
    expect(html).toContain('name="icon"');
    expect(html).toContain('id="forum-icon-preview"');
    expect(html).toContain('data-forum-icon-upload');
    expect(html).toContain('data-forum-icon-clear');
    expect(html).toContain('id="forum-icon-file"');
    expect(html).toContain("kind', 'forum'");
    // 列表第一列之后是图标列（默认图标占位）
    expect(html).toContain('class="forum-icon-thumb"');
    expect(html).toContain(DEFAULT_FORUM_ICON);
    // 编辑行带 data-icon 供弹窗回填
    expect(html).toContain('data-icon=');
  });

  it('后台 POST /admin/forums 把 icon 存下来（站内路径）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const page = await client.get('/admin/forums');
    const html = await page.text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';
    const res = await client.post('/admin/forums', {
      _csrf: csrf,
      fid: '1',
      name: '实用收藏',
      brief: '',
      announcement: '',
      orderby: '0',
      visible: '1',
      icon: '/img/forum/202612/forum-abc.png',
    });
    expect(res.status).toBeLessThan(400);
    expect(listForumsAdmin(env.db).find((r) => r.fid === 1)?.icon).toBe('/img/forum/202612/forum-abc.png');
  });

  it('非法 icon 提交被拒并回填表单（弹窗保持打开、不落库）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums')).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';
    const res = await client.post('/admin/forums', {
      _csrf: csrf,
      fid: '1',
      name: '实用收藏',
      brief: '',
      announcement: '',
      orderby: '0',
      visible: '1',
      icon: 'javascript:alert(1)',
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('版块图标地址不合法');
    expect(listForumsAdmin(env.db).find((r) => r.fid === 1)?.icon).toBe('');
  });

  it('public/img/forum.png 默认图标存在（旧站 view/img/forum.png）', () => {
    expect(existsSync(new URL('../public/img/forum.png', import.meta.url))).toBe(true);
    expect(DEFAULT_FORUM_ICON).toBe('/static/img/forum.png');
  });
});

describe('2) 版块页右侧显示版块信息（含图标）', () => {
  it('侧栏是 card-forum-info：图标 + 版块名 + 简介 + 今日统计，不再有全局站点卡', async () => {
    seedForums();
    env.db.prepare("UPDATE forums SET icon = '/img/forum/202612/forum-a.png' WHERE fid = 1").run();
    const html = await (await env.app.request('/f/1')).text();
    expect(html).toContain('card-forum-info');
    expect(html).toContain('id="forum-info-icon"');
    expect(html).toContain('src="/img/forum/202612/forum-a.png"');
    expect(html).toContain('实用收藏');
    expect(html).toContain('收藏好用的东西');
    expect(html).toContain('今日帖子');
    expect(html).toContain('今日主题');
    expect(html).not.toContain('card-site-info');
    // 不再显示全局站点统计（用户数/在线）
    expect(html).not.toContain('用户数');
  });

  it('未设图标时回落默认图标 /static/img/forum.png', async () => {
    seedForums();
    const html = await (await env.app.request('/f/2')).text();
    expect(html).toContain('id="forum-info-icon"');
    expect(html).toContain('src="/static/img/forum.png"');
  });

  it('todayPosts / todayThreads 只算本版块今天创建的', async () => {
    seedForums();
    const now = Math.floor(Date.now() / 1000);
    const old = now - 3 * 86400;
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (1, 1, 1, '今天的主题', ?, ?)")
      .run(now, now);
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (2, 1, 1, '旧主题', ?, ?)")
      .run(old, old);
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (3, 2, 1, '别版块今天', ?, ?)")
      .run(now, now);
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, message, create_date) VALUES (1, 1, 1, 1, '<p>a</p>', ?)")
      .run(now);
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, message, create_date) VALUES (2, 2, 1, 1, '<p>b</p>', ?)")
      .run(old);
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, message, create_date) VALUES (3, 3, 1, 1, '<p>c</p>', ?)")
      .run(now);

    const html = await (await env.app.request('/f/1')).text();
    const todayPosts = /今日帖子<\/span>\s*<br\s*\/?>\s*<b>(\d+)<\/b>/.exec(html)?.[1];
    const todayThreads = /今日主题<\/span>\s*<br\s*\/?>\s*<b>(\d+)<\/b>/.exec(html)?.[1];
    expect(todayThreads).toBe('1');
    expect(todayPosts).toBe('1');
  });

  it('forumIconUrl 对非法/空值回落默认图标', () => {
    expect(forumIconUrl('')).toBe(DEFAULT_FORUM_ICON);
    expect(forumIconUrl(undefined)).toBe(DEFAULT_FORUM_ICON);
    expect(forumIconUrl('javascript:alert(1)')).toBe(DEFAULT_FORUM_ICON);
    expect(forumIconUrl('//evil.com/a.png')).toBe(DEFAULT_FORUM_ICON);
    expect(forumIconUrl('/img/forum/a.png')).toBe('/img/forum/a.png');
    expect(forumIconUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
  });
});

describe('3) 标签页右侧上方显示所属版块信息', () => {
  function seedTag(): void {
    seedForums();
    env.db.prepare("UPDATE forums SET icon = '/img/forum/202612/forum-a.png' WHERE fid = 1").run();
    env.db.prepare("INSERT INTO tags (tagid, fid, name, visible) VALUES (1, 1, '技术', 1)").run();
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (10, 1, 1, '技术主题', 0, 0)")
      .run();
    env.db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (10, 1)').run();
  }

  it('标签页右侧上方是所属版块的 card-forum-info（图标 + 版块名 + 简介），不是站点信息', async () => {
    seedTag();
    const html = await (await env.app.request('/tag/1')).text();
    expect(html).toContain('card-forum-info');
    expect(html).toContain('id="forum-info-icon"');
    expect(html).toContain('src="/img/forum/202612/forum-a.png"');
    expect(html).toContain('收藏好用的东西');
    expect(html).toContain('href="/f/1"');
    expect(html).not.toContain('card-site-info');
    // 版块信息卡排在标签信息卡之前（右侧上方）
    expect(html.indexOf('card-forum-info')).toBeLessThan(html.indexOf('标签信息'));
  });

  it('版块信息卡在右侧栏内（不跑到主栏）', async () => {
    seedTag();
    const html = await (await env.app.request('/tag/1')).text();
    const asideAt = html.indexOf('d-lg-block aside');
    const infoAt = html.indexOf('card-forum-info');
    expect(asideAt).toBeGreaterThan(-1);
    expect(infoAt).toBeGreaterThan(asideAt);
    expect(html.indexOf('card-threadlist')).toBeLessThan(asideAt);
  });

  it('标签无所属版块（fid=0）时回落站点信息卡，不报错', async () => {
    env.db.prepare("INSERT INTO tags (tagid, fid, name, visible) VALUES (5, 0, '孤立标签', 1)").run();
    const res = await env.app.request('/tag/5');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('card-site-info');
    expect(html).not.toContain('card-forum-info');
  });

  it('标签页标签卡仍在版块信息卡下方（用户 1.0.16 的布局不回退）', async () => {
    seedTag();
    const html = await (await env.app.request('/tag/1')).text();
    expect(html).toContain('card-forum-tags');
    expect(html.indexOf('card-forum-tags')).toBeGreaterThan(html.indexOf('card-forum-info'));
  });
});

describe('4) 样式与迁移', () => {
  it('site.css 有版块信息卡图标样式（6rem，对齐旧站 logo-5）', () => {
    const css = readFileSync(new URL('../public/css/site.css', import.meta.url), 'utf8');
    expect(css).toContain('.card-forum-info .forum-info-icon');
    expect(css).toMatch(/\.card-forum-info \.forum-info-icon \{[\s\S]*?height:\s*6rem/);
  });

  it('后台自带样式含版块图标缩略图/预览（后台只加载 bootstrap 与 ADMIN_STYLES，不能再漏）', () => {
    const layout = readFileSync(new URL('../src/views/admin/layout.tsx', import.meta.url), 'utf8');
    expect(layout).toContain('.forum-icon-thumb{');
    expect(layout).toContain('.forum-icon-preview{');
    expect(layout).toContain('.forum-icon-field{');
    // 弹窗里的容器用 forum-icon-field（flex 可收缩），否则预览图会撑破弹窗
    const view = readFileSync(new URL('../src/views/admin/forums.tsx', import.meta.url), 'utf8');
    expect(view).toContain('class="forum-icon-field"');
  });

  it('运行期幂等补列含 forums.icon（存量库启动即补）', () => {
    const src = readFileSync(new URL('../src/db/runtime-schema.ts', import.meta.url), 'utf8');
    expect(src).toContain("table: 'forums', column: 'icon'");
  });
});
