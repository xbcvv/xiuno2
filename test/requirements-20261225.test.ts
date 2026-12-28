/**
 * 2026-12-25 八项改动的回归测试：
 * 1) 头像并入账号管理（设置中心不再有 mail/oauth/avatar 分组）；
 * 2) 友链在链接管理内（/admin/links?slot=friendlink）；
 * 3) 设置中心不再出现邮件/微信/QQ 登录项；
 * 4) 版块管理可新增/编辑/隐藏版块；
 * 5) 字号按源码（bootstrap-bbs.css 14px 不被覆盖，此处只测 CSS 未被 site.css 改写）；
 * 6) 回到顶部按钮存在于前台页面；
 * 7) 轮播/banner 未配图不输出、配图后输出；轮播仅首页；
 * 8) 发帖/编辑页有附件上传控件。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestClient, makeEnv, setupFirstAdmin, PNG_1X1, type TestEnv } from './admin-helpers.js';
import { SETTING_DEFS, SETTING_GROUPS } from '../src/settings.js';
import { deleteForum, saveForum } from '../src/admin/forums.js';
import { saveCarousel } from '../src/carousel.js';
import { saveBanner } from '../src/banner.js';
import { saveTagForForum, listVisibleTagsByForum } from '../src/tags.js';

const envs: TestEnv[] = [];

function newEnv(): TestEnv {
  const env = makeEnv();
  envs.push(env);
  return env;
}

afterEach(() => {
  while (envs.length > 0) envs.pop()?.cleanup();
});

describe('2026-12-25 需求：设置中心瘦身', () => {
  it('mail / oauth / avatar 分组与键均已移除；横幅改由「轮播图」页管理，设置中心不再有 banner 分组', () => {
    const groupIds = SETTING_GROUPS.map((g) => g.id);
    expect(groupIds).not.toContain('mail');
    expect(groupIds).not.toContain('oauth');
    expect(groupIds).not.toContain('avatar');
    // v1.0.14：横幅迁到 banners 表，设置中心的 banner 分组已移除
    expect(groupIds).not.toContain('banner');

    const keys = SETTING_DEFS.map((d) => d.key);
    expect(keys.some((k) => k.startsWith('mail.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('oauth.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('avatar.'))).toBe(false);
    expect(keys.some((k) => k.startsWith('banner.'))).toBe(false);
  });

  it('设置中心页面不出现邮件/微信/QQ 登录字样', async () => {
    const env = newEnv();
    const { client } = await setupFirstAdmin(env);
    for (const tab of SETTING_GROUPS.map((g) => g.id)) {
      const res = await client.get(`/admin/settings?tab=${tab}`);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body, `tab=${tab} 出现邮件设置`).not.toContain('mail.');
      expect(body, `tab=${tab} 出现微信登录`).not.toContain('微信');
      expect(body, `tab=${tab} 出现 QQ 登录`).not.toContain('QQ');
    }
  });
});

describe('2026-12-25 需求：头像在账号管理、友链在链接管理', () => {
  it('账号管理页含头像上传入口；设置中心不再有头像分组', async () => {
    const env = newEnv();
    const { client } = await setupFirstAdmin(env);
    const accounts = await (await client.get('/admin/accounts')).text();
    expect(accounts).toContain('avatar');
    const settings = await (await client.get('/admin/settings')).text();
    expect(settings).not.toContain('avatar.maxSize');
  });

  it('链接管理有友链选项卡与新增表单', async () => {
    const env = newEnv();
    const { client } = await setupFirstAdmin(env);
    const res = await client.get('/admin/links?slot=friendlink');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('friendlink');
    expect(body).toContain('友链');
  });

  it('账号头像上传：POST /admin/accounts/:uid/avatar 落盘并更新 users.avatar', async () => {
    const env = newEnv();
    const { client, uid } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin/accounts');
    const res = await client.postFile(
      `/admin/accounts/${uid}/avatar`,
      { _csrf: token },
      { field: 'avatar', name: 'a.png', type: 'image/png', bytes: PNG_1X1 },
    );
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT avatar FROM users WHERE uid = ?').get(uid) as { avatar: string };
    expect(row.avatar).toMatch(/^\d+\.png$/);
    const file = join(env.dataDir, 'upload', 'avatar', '000', `${uid}.png`);
    expect(existsSync(file)).toBe(true);
  });
});

describe('2026-12-25 需求：版块管理', () => {
  it('后台版块页可访问，保存新板块后前台导航出现且隐藏版块不出现', async () => {
    const env = newEnv();
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin/forums');
    const res = await client.post('/admin/forums', {
      _csrf: token,
      name: '新技术板块',
      brief: '',
      announcement: '',
      orderby: '5',
      visible: '1',
    });
    expect(res.status).toBe(302);
    const created = env.db.prepare('SELECT fid FROM forums WHERE name = ?').get('新技术板块') as { fid: number };
    expect(created.fid).toBeGreaterThan(0);

    const home = await (await client.get('/')).text();
    expect(home).toContain('新技术板块');

    // 隐藏后从首页导航消失
    saveForum(env.db, {
      fid: created.fid,
      name: '新技术板块',
      brief: '',
      announcement: '',
      orderby: 5,
      visible: false,
    });
    const home2 = await (await client.get('/')).text();
    expect(home2).not.toContain('新技术板块');
  });

  it('有主题的版块不可删除（保守策略）', () => {
    const env = newEnv();
    env.db.prepare("INSERT INTO forums (fid, name) VALUES (2, '有帖版块')").run();
    env.db.prepare("INSERT INTO threads (tid, fid, uid, subject) VALUES (1, 2, 1, 't')").run();
    const result = deleteForum(env.db, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('主题');
  });
});

describe('2026-12-25 需求：回到顶部、轮播与 banner', () => {
  it('前台页面含回到顶部按钮与脚本', async () => {
    const env = newEnv();
    const res = await env.app.request('/');
    const body = await res.text();
    expect(body).toContain('id="back-to-top"');
    expect(body).toContain('/static/js/back-to-top.js');
  });

  it('未配图时首页不输出轮播与 banner 容器', async () => {
    const env = newEnv();
    const body = await (await env.app.request('/')).text();
    expect(body).not.toContain('data-carousel="1"');
    expect(body).not.toContain('data-banner="1"');
    expect(body).not.toContain('/static/js/carousel.js');
  });

  it('配了首页横幅与轮播后首页输出；轮播仅首页，版块页不输出轮播', async () => {
    const env = newEnv();
    env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (1, '版块一', 1)").run();
    expect(
      saveBanner(env.db, { kind: 'home', fid: 0, title: '', image: '/img/banner/home.png', url: '', height: 0, sort: 0, visible: true }).ok,
    ).toBe(true);
    expect(saveCarousel(env.db, { title: '轮播一', image: '/img/banner/c1.png', url: '/t/1', sort: 1, visible: true }).ok).toBe(true);

    const home = await (await env.app.request('/')).text();
    expect(home).toContain('data-carousel="1"');
    expect(home).toContain('/static/js/carousel.js');
    expect(home).toContain('data-banner="1"');
    expect(home).toContain('/img/banner/home.png');

    const forum = await (await env.app.request('/f/1')).text();
    expect(forum).not.toContain('data-carousel="1"');
    expect(forum).not.toContain('data-banner="1"');
  });

  it('版块配了横幅后版块页输出；没配图不输出', async () => {
    const env = newEnv();
    env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (1, '版块一', 1)").run();
    expect(
      saveBanner(env.db, { kind: 'forum', fid: 1, title: '', image: '/img/banner/f1.png', url: '', height: 0, sort: 0, visible: true }).ok,
    ).toBe(true);
    const body = await (await env.app.request('/f/1')).text();
    expect(body).toContain('data-banner="1"');
    expect(body).toContain('/img/banner/f1.png');
  });

  it('轮播/横幅脚本与样式资源存在，且无外部 CDN', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    expect(css).toContain('.carousel-block');
    expect(css).toContain('#back-to-top');
    const js = readFileSync('public/js/carousel.js', 'utf8');
    expect(js).not.toMatch(/https?:\/\//);
    const top = readFileSync('public/js/back-to-top.js', 'utf8');
    expect(top).toContain('back-to-top');
  });
});

describe('2026-12-25 需求：附件上传与字号', () => {
  it('发帖页含附件上传控件（登录后）', async () => {
    const env = newEnv();
    const { client, uid } = await setupFirstAdmin(env);
    client.loginAs(uid);
    env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (2, '版块二', 1)").run();
    const body = await (await client.get('/thread-create')).text();
    expect(body).toContain('attach');
    expect(body).toContain('/static/js/attach.js');
  });

  it('字号口径：源码 bootstrap-bbs.css 仍是 14px，site.css 不得再覆盖根字号', () => {
    // 源码 CSS 原样保留（不得改动，便于与旧站逐字节对照）
    const bbs = readFileSync('public/css/bootstrap-bbs.css', 'utf8');
    expect(bbs).toContain('font-size: 14px');

    // v1.0.14 曾整体放大到 17px，用户反馈「太大、不合适」→ v1.0.15 起完全沿用旧站尺度，
    // site.css 不再声明 html/body 字号（避免与 bootstrap-bbs.css 抢优先级）。
    const css = readFileSync('public/css/site.css', 'utf8');
    expect(css).not.toMatch(/(^|\})\s*html\s*\{\s*font-size/);
    expect(css).not.toMatch(/(^|\})\s*body\s*\{\s*font-size/);
  });
});
