/**
 * v1.0.15 需求测试（用户 2026-12-25 第三轮反馈，共 8 项）。
 *
 * 1. 首页字号/布局照 xiuno（撤销 1.0.14 的 17px 放大），后台不动；
 * 2. 版块页标签行超出可滚动，不裁掉最底部标签；
 * 3. 新增版块弹窗里也能加标签（先暂存，保存版块后归属）；
 * 4. 后台导航「轮播图」改名；版块横幅行按钮对齐；
 * 5. 新增横幅弹窗不再选位置（首页/版块各自入口）；
 * 6. 轮播轮换时长可配置（默认 5 秒）；
 * 7. 首页横幅位于主栏最顶端（参考图红框位置），与主栏左对齐；
 * 8. 后台右上角（头像/用户名/前台/退出）垂直对齐。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import { saveBanner } from '../src/banner.js';
import { saveCarousel, readCarouselInterval, CAROUSEL_INTERVAL_DEFAULT } from '../src/carousel.js';
import { parsePendingTags, saveTagForForum, listVisibleTagsByForum } from '../src/tags.js';
import { writeSetting } from '../src/settings.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

function seedForums(): void {
  env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (1, '实用收藏', 1)").run();
  env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (2, 'NAS程序', 1)").run();
}

function seedUser(): number {
  const info = env.db
    .prepare("INSERT INTO users (gid, email, username, password_hash, password_algo) VALUES (2, 'u@example.com', 'u1', 'x', 'scrypt')")
    .run();
  return Number(info.lastInsertRowid);
}

describe('1) 首页字号与布局照 xiuno', () => {
  it('site.css 不再声明 html / body 字号（旧站 14px 基准不被覆盖）', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    expect(css).not.toMatch(/(^|\})\s*html\s*\{\s*font-size/);
    expect(css).not.toMatch(/(^|\})\s*body\s*\{\s*font-size/);
  });

  it('后台不加载 site.css（前台字号改动不影响后台）', () => {
    const layout = readFileSync('src/views/admin/layout.tsx', 'utf8');
    expect(layout).not.toContain('site.css');
  });

  it('bootstrap-bbs.css 与旧站逐字节一致（14px 基准）', () => {
    const bbs = readFileSync('public/css/bootstrap-bbs.css', 'utf8');
    expect(bbs).toContain('font-size: 14px');
  });
});

describe('2) 版块页标签行可滚动', () => {
  it('标签单元格限高 + 纵向滚动，不再裁掉最下面的标签', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    const block = css.slice(css.indexOf('table.nav_tag_list td:last-child'));
    expect(block).toContain('overflow-y: auto');
    expect(block).toMatch(/max-height:\s*[\d.]+rem/);
  });

  it('标签项 inline-block 且留底部间距（滚动到底能看全）', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    const block = css.slice(css.indexOf('table.nav_tag_list td a'));
    expect(block).toContain('display: inline-block');
    expect(block).toContain('margin-bottom');
  });
});

describe('3) 新增版块弹窗里可加标签', () => {
  it('标签区在新增版块时也显示（不再默认隐藏）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums?new=1')).text();
    expect(html).toContain('id="forum-tags-box"');
    // 不得再被 style="display:none" 隐藏
    expect(/id="forum-tags-box"[\s\S]{0,80}display:none/.test(html)).toBe(false);
    expect(html).toContain('data-tag-new="1"');
    expect(html).toContain('name="pending_tags"');
  });

  it('pending_tags 解析：非法 JSON / 非数组 / 空名被丢弃，超 50 条截断', () => {
    expect(parsePendingTags('not-json')).toEqual([]);
    expect(parsePendingTags('{"a":1}')).toEqual([]);
    expect(parsePendingTags(JSON.stringify([{ name: '' }, { name: '  ' }]))).toEqual([]);
    const ok = parsePendingTags(JSON.stringify([{ name: 'DSM', rank: 3, style: 'primary', visible: true }]));
    expect(ok).toEqual([{ name: 'DSM', rank: 3, style: 'primary', visible: true }]);
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `t${i}`, rank: 0, style: '', visible: true }));
    expect(parsePendingTags(JSON.stringify(many)).length).toBe(50);
  });

  it('新增版块时提交的待保存标签，保存后归属到新版块', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/forums');
    const res = await client.post('/admin/forums', {
      _csrf: token,
      name: '影视',
      brief: '',
      announcement: '',
      orderby: '3',
      visible: '1',
      pending_tags: JSON.stringify([
        { name: '影单', rank: 1, style: 'danger', visible: true },
        { name: '剧集', rank: 0, style: '', visible: true },
      ]),
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare("SELECT fid FROM forums WHERE name = '影视'").get() as { fid: number } | undefined;
    expect(row).toBeDefined();
    const fid = row?.fid ?? 0;
    const names = listVisibleTagsByForum(env.db, fid).map((t) => t.name).sort();
    expect(names).toEqual(['剧集', '影单'].sort());
    // 其它版块看不到
    expect(listVisibleTagsByForum(env.db, 1).map((t) => t.name)).not.toContain('影单');
  });

  it('待保存标签里只有部分合法/重名时：合法项照常入库，不拖累整批', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/forums');
    const res = await client.post('/admin/forums', {
      _csrf: token,
      name: '影视二',
      brief: '',
      announcement: '',
      orderby: '4',
      visible: '1',
      // 第二、三条为非法（空名/超长），parsePendingTags 会先过滤掉
      pending_tags: JSON.stringify([
        { name: '影单', rank: 0, style: '', visible: true },
        { name: '', rank: 0, style: '', visible: true },
        { name: 'x'.repeat(30), rank: 0, style: '', visible: true },
      ]),
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare("SELECT fid FROM forums WHERE name = '影视二'").get() as { fid: number } | undefined;
    expect(row).toBeDefined();
    const names = listVisibleTagsByForum(env.db, row?.fid ?? 0).map((t) => t.name);
    expect(names).toContain('影单');
  });

  it('待保存标签不进入其它版块（fid 由版块保存结果决定）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/forums');
    await client.post('/admin/forums', {
      _csrf: token,
      name: '影视',
      brief: '',
      announcement: '',
      orderby: '3',
      visible: '1',
      pending_tags: JSON.stringify([{ name: '影单', rank: 0, style: '', visible: true }]),
    });
    expect(listVisibleTagsByForum(env.db, 1).length).toBe(0);
    expect(listVisibleTagsByForum(env.db, 2).length).toBe(0);
  });
});

describe('4) 后台导航改名 + 横幅行对齐', () => {
  it('后台导航要叫「轮播与横幅」', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('轮播与横幅');
    const layout = readFileSync('src/views/admin/layout.tsx', 'utf8');
    expect(layout).not.toMatch(/label: '轮播图'/);
  });

  it('版块横幅表：预览/标题/显示/操作 分列，逐行高度一致', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    saveBanner(env.db, { kind: 'forum', fid: 2, title: 'NAS 横幅', image: '/img/banner/n.png', url: '', height: 0, sort: 0, visible: true });
    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('banner-table');
    expect(html).toContain('banner-thumb');
    expect(html).toContain('banner-line');
    // 列为 版块 / 预览 / 标题·跳转 / 显示 / 操作（操作列独占，按钮不再挤在横幅列里）
    expect(html).toMatch(/<th[^>]*>预览<\/th>/);
    expect(html).toMatch(/<th[^>]*>显示<\/th>/);
    expect(html).toContain('.banner-line{display:flex');
  });
});

describe('5) 新增横幅弹窗不再选位置', () => {
  it('横幅弹窗里没有位置下拉，只有只读位置展示', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/carousels?banner=home')).text();
    expect(html).not.toMatch(/<select[^>]*id="banner-kind"/);
    expect(html).not.toMatch(/<select[^>]*id="banner-fid"/);
    expect(html).toContain('id="banner-location"');
    // kind/fid 仍以 hidden 随表单提交（由点开的入口决定）
    expect(html).toMatch(/<input[^>]*type="hidden"[^>]*id="banner-kind"/);
  });

  it('首页横幅与版块横幅入口各自带固定 kind/fid', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('data-kind="home"');
    expect(html).toContain('data-kind="forum"');
    expect(/data-banner-new="1"[^>]*data-kind="forum"[^>]*data-fid="2"/.test(html)).toBe(true);
  });
});

describe('6) 轮播轮换时长可配置', () => {
  it('默认 5 秒；设置项可改并生效到前台 data-interval', async () => {
    seedForums();
    expect(readCarouselInterval(env.db)).toBe(CAROUSEL_INTERVAL_DEFAULT);
    expect(CAROUSEL_INTERVAL_DEFAULT).toBe(5);

    saveCarousel(env.db, { title: '', image: '/img/c/1.png', url: '', sort: 0, visible: true });
    const before = await (await env.app.request('/')).text();
    expect(before).toContain('data-interval="5000"');

    writeSetting(env.db, 'carousel.interval', '12');
    expect(readCarouselInterval(env.db)).toBe(12);
    const after = await (await env.app.request('/')).text();
    expect(after).toContain('data-interval="12000"');
  });

  it('非法值回落默认；越界被夹到 1–600', () => {
    expect(readCarouselInterval(env.db)).toBe(5);
    writeSetting(env.db, 'carousel.interval', 'abc');
    expect(readCarouselInterval(env.db)).toBe(5);
    writeSetting(env.db, 'carousel.interval', '0');
    expect(readCarouselInterval(env.db)).toBe(5);
    writeSetting(env.db, 'carousel.interval', '9999');
    expect(readCarouselInterval(env.db)).toBe(600);
  });

  it('设置中心「轮播与横幅」分组里有轮换时长字段', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin/settings?tab=carousel')).text();
    expect(html).toContain('carousel.interval');
    expect(html).toContain('轮换时长');
  });
});

describe('7) 首页横幅在主栏最顶端', () => {
  it('横幅是全宽通栏（col-12）且位于主栏/侧栏那一行之前', async () => {
    seedForums();
    saveBanner(env.db, { kind: 'home', fid: 0, title: '', image: '/img/banner/home.png', url: '', height: 0, sort: 0, visible: true });
    const html = await (await env.app.request('/')).text();
    const bannerAt = html.indexOf('banner-block');
    const mainAt = html.indexOf('col-lg-9 main');
    const asideAt = html.indexOf('col-lg-3');
    expect(bannerAt).toBeGreaterThan(0);
    expect(bannerAt).toBeLessThan(mainAt);
    expect(asideAt).toBeGreaterThan(mainAt);
    // 参考图红框：横幅横跨整个内容区（含侧栏），因此是 col-12 而不是 col-lg-9
    const slice = html.slice(bannerAt - 400, bannerAt);
    expect(slice).toContain('col-12');
    expect(slice).not.toContain('col-lg-9');
  });

  it('横幅在轮播之上（首页最顶端）', async () => {
    seedForums();
    saveBanner(env.db, { kind: 'home', fid: 0, title: '', image: '/img/banner/home.png', url: '', height: 0, sort: 0, visible: true });
    saveCarousel(env.db, { title: '', image: '/img/c/1.png', url: '', sort: 0, visible: true });
    const html = await (await env.app.request('/')).text();
    expect(html.indexOf('banner-block')).toBeLessThan(html.indexOf('carousel-block'));
  });

  it('未配首页横幅时不输出横幅节点，版面不留空白', async () => {
    seedForums();
    const html = await (await env.app.request('/')).text();
    expect(html).not.toContain('banner-block');
  });
});

describe('8) 后台右上角对齐', () => {
  it('顶栏导航项统一高度并垂直居中', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin')).text();
    expect(html).toContain('#header .navbar-nav{align-items:center}');
    expect(html).toContain('#header .navbar-nav .nav-link{display:inline-flex;align-items:center;height:38px');
  });

  it('头像与文字同一基线（avatar 24px + 居中）', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin')).text();
    expect(html).toContain('#header .avatar-1{width:24px;height:24px');
  });
});
