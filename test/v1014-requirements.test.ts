/**
 * v1.0.14 需求测试：弹窗式后台 + 横幅归位 + 版块标签隔离 + 外链支持。
 *
 * 覆盖用户 2026-12-25 第二轮反馈：
 * 1. 版块、轮播图的新建/编辑改弹窗（检查弹窗节点与编辑回填入口存在）；
 * 2. 首页 banner 不显示（改用 banners 表 + 旧 settings 迁移）；
 * 3. 轮播图支持 https:// 外链；
 * 4. 版块顶部横幅在「轮播图」页管理；
 * 5. 版块标签按版块隔离（xn_tag）；
 * 6. 字号放大（在 requirements-20261225 里守护）。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import { createDb } from '../src/db.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveBanner, listAllBanners, loadHomeBanner, loadForumBanner } from '../src/banner.js';
import { saveCarousel, listCarouselsForFront } from '../src/carousel.js';
import { saveTagForForum, listVisibleTagsByForum, deleteTag, setThreadTags, pickTagIdsForForum } from '../src/tags.js';
import { listThreadsByTag } from '../src/repo.js';
import { ensureRuntimeSchema } from '../src/db/runtime-schema.js';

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

 /** 一名普通用户（标签/发帖测试不需要管理员） */
function seedUser(): number {
  const info = env.db
    .prepare("INSERT INTO users (gid, email, username, password_hash, password_algo) VALUES (2, 'u@example.com', 'u1', 'x', 'scrypt')")
    .run();
  return Number(info.lastInsertRowid);
}

function seedThread(fid: number, uid: number, title = '主题'): number {
  const info = env.db
    .prepare(
      `INSERT INTO threads (fid, uid, subject, create_date, last_date, posts, views)
       VALUES (?, ?, ?, 0, 0, 1, 0)`,
    )
    .run(fid, uid, title);
  return Number(info.lastInsertRowid);
}

describe('1) 后台弹窗：版块与轮播图', () => {
  it('版块管理页有弹窗容器与编辑回填入口，默认不打开', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums')).text();
    expect(html).toContain('id="forum-modal"');
    expect(html).toContain('data-forum-new="1"');
    expect(html).toContain('data-forum-edit="1"');
    // 默认关闭：不显示表单
    expect(html).toContain('id="forum-modal"');
    expect(/id="forum-modal"[\s\S]{0,400}style="display:none"/.test(html)).toBe(true);
  });

  it('?edit=1 时弹窗直接打开并回填版块字段', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums?edit=2')).text();
    expect(/id="forum-modal"[\s\S]{0,400}style="display:block"/.test(html)).toBe(true);
    expect(html).toContain('编辑版块 #2');
    expect(html).toContain('value="NAS程序"');
  });

  it('轮播图页含轮播与横幅两个弹窗，横幅按版块列出', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('id="carousel-modal"');
    expect(html).toContain('id="banner-modal"');
    expect(html).toContain('data-carousel-new="1"');
    expect(html).toContain('data-banner-new="1"');
    // 版块顶部横幅入口：每个版块一行「新增横幅」
    expect(html).toContain('data-kind="forum"');
    expect(html).toContain('NAS程序');
  });

  it('轮播图页不再有页面下方的常驻表单（新增仅走弹窗）', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin/carousels')).text();
    // 表单在弹窗内（modal-body 里），且有一个即可
    const formCount = (html.match(/action="\/admin\/carousels"/g) ?? []).length;
    expect(formCount).toBe(1);
    expect(html).toContain('modal-body');
  });
});

describe('2) 首页横幅：数据与渲染', () => {
  it('settings 里的旧首页横幅会迁移到 banners（启动一次）', () => {
    env.db.prepare("INSERT INTO settings (key, value) VALUES ('banner.home.image', '/img/banner/home.png')").run();
    const changes = ensureRuntimeSchema(env.db);
    expect(changes.some((c) => c.includes('banners migrated from settings'))).toBe(true);
    const home = loadHomeBanner(env.db);
    expect(home?.image).toBe('/img/banner/home.png');
    // 再次启动不重复迁移
    const again = ensureRuntimeSchema(env.db);
    expect(again.some((c) => c.includes('settings'))).toBe(false);
    expect(listAllBanners(env.db, 'home').length).toBe(1);
  });

  it('配图后首页输出横幅，未配图不输出', async () => {
    seedForums();
    const empty = await (await env.app.request('/')).text();
    expect(empty).not.toContain('banner-block');

    const r = saveBanner(env.db, {
      kind: 'home',
      fid: 0,
      title: '首页横幅',
      image: '/img/banner/home.png',
      url: '',
      height: 0,
      sort: 0,
      visible: true,
    });
    expect(r.ok).toBe(true);
    const html = await (await env.app.request('/')).text();
    expect(html).toContain('/img/banner/home.png');
  });

  it('隐藏全部首页横幅后前台不输出', async () => {
    seedForums();
    const r = saveBanner(env.db, {
      kind: 'home',
      fid: 0,
      title: '',
      image: '/img/banner/home.png',
      url: '',
      height: 0,
      sort: 0,
      visible: false,
    });
    expect(r.ok).toBe(true);
    expect(loadHomeBanner(env.db)).toBeUndefined();
    const html = await (await env.app.request('/')).text();
    expect(html).not.toContain('/img/banner/home.png');
  });
});

describe('3) 外链支持：https:// 图片地址', () => {
  it('轮播图接受 https 外链', () => {
    const r = saveCarousel(env.db, {
      title: '外链',
      image: 'https://cdn.example.com/a.jpg',
      url: 'https://example.com/x',
      sort: 1,
      visible: true,
    });
    expect(r.ok).toBe(true);
    const list = listCarouselsForFront(env.db);
    expect(list[0]?.image).toBe('https://cdn.example.com/a.jpg');
    expect(list[0]?.url).toBe('https://example.com/x');
  });

  it('横幅同样接受 https 外链', () => {
    seedForums();
    const r = saveBanner(env.db, {
      kind: 'forum',
      fid: 1,
      title: '',
      image: 'https://img.example.com/f1.webp',
      url: '',
      height: 0,
      sort: 0,
      visible: true,
    });
    expect(r.ok).toBe(true);
    expect(loadForumBanner(env.db, 1)?.image).toBe('https://img.example.com/f1.webp');
  });

  it('挡掉 javascript: / data: 地址', () => {
    const r = saveCarousel(env.db, {
      title: '',
      image: 'javascript:alert(1)',
      url: '',
      sort: 0,
      visible: true,
    });
    expect(r.ok).toBe(false);
    const r2 = saveCarousel(env.db, { title: '', image: '/a.png', url: 'javascript:alert(1)', sort: 0, visible: true });
    expect(r2.ok).toBe(false);
  });
});

describe('4) 版块顶部横幅在轮播图页管理', () => {
  it('后台轮播图页列出每个版块的横幅并可新增', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/carousels');
    const res = await client.post('/admin/banners', {
      _csrf: token,
      kind: 'forum',
      fid: '2',
      title: 'NAS 横幅',
      image: '/img/banner/nas.png',
      url: '',
      height: '120',
      sort: '0',
      visible: '1',
    });
    expect(res.status).toBe(302);
    const rows = listAllBanners(env.db, 'forum');
    expect(rows.length).toBe(1);
    expect(rows[0]?.fid).toBe(2);
    expect(rows[0]?.height).toBe(120);

    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('NAS 横幅');
  });

  it('版块管理页不再有横幅字段', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const html = await (await client.get('/admin/forums')).text();
    expect(html).not.toContain('name="banner"');
    expect(html).not.toContain('banner_url');
  });

  it('设置中心不再有首页横幅分组', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin/settings')).text();
    expect(html).not.toContain('banner.home.image');
  });

  it('设置中心不留横幅图片上传死代码（AUD-005 回归）', async () => {
    const { client } = await setupFirstAdmin(env);
    // 横幅已收进「轮播图」页；v1.0.17 起仅站点分组保留「站点介绍图片」上传，其余分组不得有上传控件
    for (const tab of ['post', 'post-info', 'attach']) {
      const html = await (await client.get(`/admin/settings?tab=${tab}`)).text();
      expect(html).not.toContain('site-image-file');
      expect(html).not.toContain('/admin/upload/image');
    }
    // 站点分组：只有站点图片一个上传入口，仍不得出现横幅相关残留
    const siteHtml = await (await client.get('/admin/settings?tab=site')).text();
    expect(siteHtml).toContain('site-image-file');
    expect(siteHtml).not.toContain('banner.home.image');
  });

  it('删版块时一并清理该版块横幅', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/forums');
    saveBanner(env.db, { kind: 'forum', fid: 2, title: '', image: '/a.png', url: '', height: 0, sort: 0, visible: true });
    const res = await client.post('/admin/forums/delete', { _csrf: token, fid: '2' });
    expect(res.status).toBe(302);
    expect(listAllBanners(env.db, 'forum').length).toBe(0);
  });
});

describe('5) 版块标签（xn_tag）：各版块互不相通', () => {
  it('标签挂在版块下；版块页只显示本版块标签', () => {
    seedForums();
    const a = saveTagForForum(env.db, 1, { name: 'DSM', rank: 0, style: 'primary', visible: true });
    const b = saveTagForForum(env.db, 2, { name: 'Docker', rank: 0, style: 'success', visible: true });
    expect(a.ok && b.ok).toBe(true);

    const f1 = listVisibleTagsByForum(env.db, 1).map((t) => t.name);
    const f2 = listVisibleTagsByForum(env.db, 2).map((t) => t.name);
    expect(f1).toEqual(['DSM']);
    expect(f2).toEqual(['Docker']);
  });

  it('同一版块不能重名，跨版块可以同名', () => {
    seedForums();
    expect(saveTagForForum(env.db, 1, { name: '教程', rank: 0, style: '', visible: true }).ok).toBe(true);
    expect(saveTagForForum(env.db, 1, { name: '教程', rank: 0, style: '', visible: true }).ok).toBe(false);
    expect(saveTagForForum(env.db, 2, { name: '教程', rank: 0, style: '', visible: true }).ok).toBe(true);
  });

  it('发帖只能选本版块标签：越权 id 被过滤、最多 4 个', () => {
    seedForums();
    const ids: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const r = saveTagForForum(env.db, 1, { name: `t${i}`, rank: 0, style: '', visible: true });
      if (r.ok) ids.push(r.tagid);
    }
    const other = saveTagForForum(env.db, 2, { name: '别版块', rank: 0, style: '', visible: true });
    expect(other.ok).toBe(true);
    const otherId = other.ok ? other.tagid : 0;

    const picked = pickTagIdsForForum(env.db, 1, [...ids.map(String), String(otherId)]);
    expect(picked.length).toBe(4);
    expect(picked).not.toContain(otherId);
    expect(picked.every((id) => ids.includes(id))).toBe(true);
  });

  it('停用的标签不出现在可选/可筛列表', () => {
    seedForums();
    const r = saveTagForForum(env.db, 1, { name: '隐藏标签', rank: 0, style: '', visible: false });
    expect(r.ok).toBe(true);
    expect(listVisibleTagsByForum(env.db, 1).length).toBe(0);
    const tagid = r.ok ? r.tagid : 0;
    expect(pickTagIdsForForum(env.db, 1, [String(tagid)])).toEqual([]);
  });

  it('标签页只列本版块的主题', () => {
    seedForums();
    const uid = seedUser();
    const tag = saveTagForForum(env.db, 1, { name: '教程', rank: 0, style: '', visible: true });
    expect(tag.ok).toBe(true);
    const tagid = tag.ok ? tag.tagid : 0;
    const t1 = seedThread(1, uid, '版块一主题');
    const t2 = seedThread(2, uid, '版块二主题');
    setThreadTags(env.db, t1, [tagid]);
    setThreadTags(env.db, t2, [tagid]);

    const page = listThreadsByTag(env.db, tagid, 1);
    expect(page.threads.map((t) => t.subject)).toEqual(['版块一主题']);
  });

  it('删除标签同时解除关联', () => {
    seedForums();
    const uid = seedUser();
    const r = saveTagForForum(env.db, 1, { name: '临时', rank: 0, style: '', visible: true });
    expect(r.ok).toBe(true);
    const tagid = r.ok ? r.tagid : 0;
    const tid = seedThread(1, uid);
    setThreadTags(env.db, tid, [tagid]);
    deleteTag(env.db, tagid);
    const n = env.db.prepare('SELECT COUNT(*) AS n FROM thread_tags WHERE tagid = ?').get(tagid) as { n: number };
    expect(n.n).toBe(0);
  });

  it('后台版块弹窗里可维护标签（GET JSON + 保存）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    const token = await client.primeCsrf('/admin/forums');
    const res = await client.post('/admin/forums/tags', {
      _csrf: token,
      fid: '1',
      name: 'NAS',
      rank: '5',
      style: 'primary',
      visible: '1',
    });
    expect(res.status).toBe(302);
    const json = (await (await client.get('/admin/forums/tags?fid=1')).json()) as {
      ok: boolean;
      tags: Array<{ name: string; rank: number; style: string }>;
      csrfToken: string;
    };
    expect(json.ok).toBe(true);
    expect(json.tags[0]).toMatchObject({ name: 'NAS', rank: 5, style: 'primary' });
    expect(json.csrfToken.length).toBeGreaterThan(10);
  });

  it('不存在的版块不能建标签', () => {
    seedForums();
    expect(saveTagForForum(env.db, 99, { name: 'x', rank: 0, style: '', visible: true }).ok).toBe(false);
  });

  it('存量库（无 fid 列）启动时会补列并按引用回填', () => {
    // 模拟 v1.0.13 的库：tags 没有 fid/rank/visible/style
    const dir = mkdtempSync(join(tmpdir(), 'xiuno2-legacy-'));
    try {
      const db = createDb({ path: join(dir, 'legacy.db') });
      db.exec('DROP TABLE tags');
      db.exec(`CREATE TABLE tags (tagid INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', tag_cate INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 0)`);
      db.prepare("INSERT INTO tags (tagid, name) VALUES (1, 'DSM')").run();
      db.prepare("INSERT INTO forums (fid, name, visible) VALUES (1, '实用收藏', 1), (2, 'NAS程序', 1)").run();
      db.prepare("INSERT INTO users (gid, email, username, password_hash, password_algo) VALUES (2, 'a@b.c', 'u', 'x', 'scrypt')").run();
      db.prepare("INSERT INTO threads (fid, uid, subject) VALUES (1, 1, 't')").run();
      db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (1, 1)').run();

      const changes = ensureRuntimeSchema(db);
      expect(changes.some((c) => c === 'tags.fid')).toBe(true);
      const row = db.prepare('SELECT fid FROM tags WHERE tagid = 1').get() as { fid: number };
      expect(row.fid).toBe(1);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('6) 前台使用标签与字号', () => {
  it('版块页标签行只列本版块标签，帖子页显示已选标签', async () => {
    seedForums();
    const uid = seedUser();
    const r = saveTagForForum(env.db, 1, { name: '独有标签', rank: 0, style: 'danger', visible: true });
    expect(r.ok).toBe(true);
    const tagid = r.ok ? r.tagid : 0;
    saveTagForForum(env.db, 2, { name: '另一版块标签', rank: 0, style: '', visible: true });
    const tid = seedThread(1, uid, '带标签的主题');
    setThreadTags(env.db, tid, [tagid]);

    const f1 = await (await env.app.request('/f/1')).text();
    expect(f1).toContain('独有标签');
    expect(f1).not.toContain('另一版块标签');

    const f2 = await (await env.app.request('/f/2')).text();
    expect(f2).toContain('另一版块标签');
    expect(f2).not.toContain('独有标签');
  });

  it('site.css 不再覆盖根字号（前台字号照旧站 14px 基准）', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    // v1.0.15：用户反馈放大后太大，改为完全沿用旧站 bootstrap-bbs.css 的 html 14px
    expect(css).not.toMatch(/(^|\})\s*html\s*\{\s*font-size/);
    expect(css).not.toMatch(/(^|\})\s*body\s*\{\s*font-size/);
  });
});
