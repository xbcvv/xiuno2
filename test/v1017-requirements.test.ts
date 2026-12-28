/**
 * v1.0.17 九项反馈验收测试（2026-12-25）。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeEnv, TestClient, PNG_1X1, setupFirstAdmin, insertAdmin, type TestEnv } from './admin-helpers.js';
import { SETTING_DEFS, readSetting, writeSetting } from '../src/settings.js';
import { ensureRuntimeSchema } from '../src/db/runtime-schema.js';
import { createDb } from '../src/db.js';
import { ensureAdminSchema } from '../src/admin/schema.js';
import { verifyPassword } from '../src/auth.js';
import { assetUrl, ASSET_VERSION } from '../src/views/asset-version.js';

const envs: TestEnv[] = [];

function env(): TestEnv {
  const e = makeEnv();
  envs.push(e);
  return e;
}

afterEach(() => {
  while (envs.length > 0) envs.pop()?.cleanup();
});

describe('v1.0.17 · 设置项删改（第 3/4 项）', () => {
  const RETIRED = [
    'site.runlevel',
    'site.runlevelReason',
    'site.userCreateOn',
    'site.userCreateEmailOn',
    'site.userResetpwOn',
    'site.urlRewriteOn',
    'site.cdnOn',
    'site.userCreateIo',
  ];

  it('设置注册表不再包含 8 个无用开关，新增站点介绍图片 site.image', () => {
    const keys = SETTING_DEFS.map((def) => def.key);
    for (const key of RETIRED) expect(keys).not.toContain(key);
    const image = SETTING_DEFS.find((def) => def.key === 'site.image');
    expect(image?.group).toBe('site');
  });

  it('启动迁移：清掉库里残留的下线设置项', () => {
    const e = env();
    for (const key of RETIRED) writeSetting(e.db, key, '1');
    writeSetting(e.db, 'site.name', '保留项');
    ensureRuntimeSchema(e.db);
    const left = e.db.prepare(`SELECT key FROM settings WHERE key IN (${RETIRED.map(() => '?').join(',')})`).all(...RETIRED);
    expect(left).toHaveLength(0);
    expect(readSetting(e.db, 'site.name')).toBe('保留项');
  });

  it('启动迁移：旧站写在站点描述里的 <img> 迁到 site.image，描述只留文字', () => {
    const e = env();
    writeSetting(e.db, 'site.description', '<img src="/img/0-logo.png" /> 欢迎访问');
    expect(readSetting(e.db, 'site.image')).toBe('');
    ensureRuntimeSchema(e.db);
    expect(readSetting(e.db, 'site.image')).toBe('/img/0-logo.png');
    expect(readSetting(e.db, 'site.description')).toBe('欢迎访问');
    // 幂等：再跑不改变
    ensureRuntimeSchema(e.db);
    expect(readSetting(e.db, 'site.image')).toBe('/img/0-logo.png');
  });

  it('启动迁移只摘走第一个 <img> 标签，其余 <img> 引用原样保留（AUD-002）', () => {
    const e = env();
    writeSetting(e.db, 'site.description', '前 <img src="/img/0-logo.png" /> 中 <img src="/img/1.png" /> 后');
    ensureRuntimeSchema(e.db);
    expect(readSetting(e.db, 'site.image')).toBe('/img/0-logo.png');
    expect(readSetting(e.db, 'site.description')).toBe('前  中 <img src="/img/1.png" /> 后');
  });

  it('启动迁移不碰未闭合的畸形 <img（AUD-002）', () => {
    const e = env();
    writeSetting(e.db, 'site.description', '<img src="/img/0-logo.png" 未闭合文字');
    ensureRuntimeSchema(e.db);
    expect(readSetting(e.db, 'site.image')).toBe('');
    expect(readSetting(e.db, 'site.description')).toBe('<img src="/img/0-logo.png" 未闭合文字');
  });
});

describe('v1.0.17 · 站点介绍图片（第 2 项）', () => {
  it('设置中心站点分组提供图片上传控件', async () => {
    const e = env();
    const { client } = await setupFirstAdmin(e);
    const html = await (await client.get('/admin/settings?tab=site')).text();
    expect(html).toContain('id="site-image-upload-btn"');
    expect(html).toContain('id="site-image-file"');
    expect(html).toContain("form.append('kind', 'site')");
  });

  it('上传接口 kind=site → 落到 /media/site/ 并回填 URL', async () => {
    const e = env();
    const { client } = await setupFirstAdmin(e);
    const token = await client.primeCsrf('/admin/settings');
    const res = await client.postFile(
      '/admin/upload/image',
      { _csrf: token, kind: 'site' },
      { field: 'file', name: 'logo.png', type: 'image/png', bytes: PNG_1X1 },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; url?: string };
    expect(body.ok).toBe(true);
    expect(body.url?.startsWith('/media/site/')).toBe(true);
    const relative = body.url!.slice('/media/'.length);
    expect(existsSync(join(e.dataDir, 'media', relative))).toBe(true);
  });

  it('首页把站点图片渲染在站点描述上方', async () => {
    const e = env();
    writeSetting(e.db, 'site.image', '/img/0-logo.png');
    writeSetting(e.db, 'site.description', '这里是站点描述');
    const html = await (await new TestClient(e).get('/')).text();
    const imagePos = html.indexOf('class="site-intro-image"');
    // 描述文字在 <meta name="description"> 里也有一份，这里只比正文里的第一处
    const descPos = html.indexOf('这里是站点描述', imagePos);
    expect(imagePos).toBeGreaterThan(-1);
    expect(descPos).toBeGreaterThan(-1);
    expect(imagePos).toBeLessThan(descPos);
    expect(html).toContain('src="/img/0-logo.png"');
  });

  it('site.image 非站内路径/外链不渲染（安全白名单）', async () => {
    const e = env();
    writeSetting(e.db, 'site.image', 'javascript:alert(1)');
    const html = await (await new TestClient(e).get('/')).text();
    expect(html).not.toContain('site-intro-image');
    expect(html).not.toContain('javascript:alert(1)');
  });

  it('site.image 反斜杠绕过（/\\evil.com）被拒（AUD-003）', async () => {
    const e = env();
    writeSetting(e.db, 'site.image', '/\\evil.com/x.png');
    const html = await (await new TestClient(e).get('/')).text();
    expect(html).not.toContain('site-intro-image');
    expect(html).not.toContain('evil.com');
  });
});

// v1.0.31：默认管理员种子机制已整体移除，相关测试迁移到 test/v1031-setup-first.test.ts

describe('v1.0.17 · 账号管理弹窗（第 6 项）', () => {
  it('默认列表页弹窗关闭，编辑按钮携带 data-account-edit 供弹窗回填', async () => {
    const e = env();
    const { client } = await setupFirstAdmin(e);
    const html = await (await client.get('/admin/accounts')).text();
    expect(html).toContain('id="account-modal"');
    expect(html).toContain('data-account-edit="1"');
    expect(html).toContain('style="display:none"');
    expect(html).not.toContain('id="account-form" style="display:none"');
  });

  it('?new=1 与 ?edit=uid 时弹窗打开', async () => {
    const e = env();
    const { client, uid } = await setupFirstAdmin(e);
    const newHtml = await (await client.get('/admin/accounts?new=1')).text();
    expect(newHtml).toContain('id="account-modal"');
    expect(newHtml).toMatch(/id="account-modal"[\s\S]*?style="display:block"/);
    expect(newHtml).toContain('>新建账号<');

    const editHtml = await (await client.get(`/admin/accounts?edit=${uid}`)).text();
    expect(editHtml).toMatch(/id="account-modal"[\s\S]*?style="display:block"/);
    expect(editHtml).toContain(`编辑账号 #${uid}`);
  });

  it('头像上传失败时重新打开弹窗并显示错误（AUD-004）', async () => {
    const e = env();
    const { client, uid } = await setupFirstAdmin(e);
    const token = await client.primeCsrf(`/admin/accounts?edit=${uid}`);
    const res = await client.postFile(
      `/admin/accounts/${uid}/avatar`,
      { _csrf: token },
      { field: 'avatar', name: 'x.txt', type: 'text/plain', bytes: new Uint8Array([104, 105]) },
    );
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toMatch(/id="account-modal"[\s\S]*?style="display:block"/);
    expect(html).toContain('头像只支持 PNG / JPG / GIF / WebP 图片。');
    expect(html).toContain(`编辑账号 #${uid}`);
  });

  it('表单校验失败时重新打开弹窗并保留输入', async () => {
    const e = env();
    const { client } = await setupFirstAdmin(e);
    const token = await client.primeCsrf('/admin/accounts?new=1');
    const res = await client.post('/admin/accounts', {
      _csrf: token,
      username: 'newbie',
      email: 'not-an-email',
      mobile: '',
      role: 'user',
      password: 'password-123',
      password2: 'password-123',
    });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toMatch(/id="account-modal"[\s\S]*?style="display:block"/);
    expect(html).toContain('value="newbie"');
  });
});

describe('v1.0.17 · 轮播/横幅建议尺寸提示（第 7 项）', () => {
  it('轮播与横幅弹窗都给出建议尺寸', async () => {
    const e = env();
    const { client } = await setupFirstAdmin(e);
    const html = await (await client.get('/admin/carousels')).text();
    expect(html).toContain('建议尺寸：1140 × 280 px');
    expect(html).toContain('建议尺寸：1140 × 140 px');
  });
});

describe('v1.0.17 · 标签页保留右侧模块（第 9 项）', () => {
  function seed(e: TestEnv): void {
    e.db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
    e.db.prepare('INSERT INTO tags (tagid, name, fid, tag_cate, count) VALUES (?, ?, ?, ?, ?)').run(1, '技术', 1, 0, 0);
    e.db.prepare('INSERT INTO tags (tagid, name, fid, tag_cate, count) VALUES (?, ?, ?, ?, ?)').run(2, '生活', 1, 0, 0);
    e.db
      .prepare('INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(10, 1, 1, '技术主题', 1700000010, 1700000010, 0);
    e.db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (?, ?)').run(10, 1);
  }

  it('点击标签后的列表页仍带右侧栏（发新帖 / 版块信息 / 标签信息 / 标签卡）', async () => {
    const e = env();
    seed(e);
    const html = await (await new TestClient(e).get('/tag/1')).text();
    expect(html).toContain('d-lg-block aside');
    expect(html).toContain('发新帖');
    // v1.0.19：标签属于版块时，右侧上方显示该版块信息（不再是全局站点信息）
    expect(html).toContain('card-forum-info');
    expect(html).toContain('标签信息');
    expect(html).toContain('本标签主题');
    expect(html).toContain('card-forum-tags');
    // 同版块其它标签也能切（当前标签高亮 active）
    expect(html).toContain('href="/tag/2"');
    expect(html).toContain('badge-light border active');
  });

  it('顶部导航在标签页也带全站版块列表', async () => {
    const e = env();
    seed(e);
    const html = await (await new TestClient(e).get('/tag/1')).text();
    expect(html).toContain('href="/f/1"');
    expect(html).toContain('综合');
  });
});

describe('v1.0.17 · 版块标签样式（第 1 项）', () => {
  it('标签字号与「本版主题/页码」同级并放大间距', () => {
    const css = readFileSync(new URL('../public/css/site.css', import.meta.url), 'utf8');
    const start = css.indexOf('.card-forum-tags .forum-tag-box a {');
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('}', start));
    expect(block).toContain('font-size: 1em');
    expect(block).toContain('font-weight: 400');
    expect(block).toContain('margin-right: 0.6rem');
    expect(block).toContain('margin-bottom: 0.65rem');
    expect(block).toContain('padding: 0.3rem 0.6rem');
  });
});


describe('v1.0.17 · 静态资源戳不重复追加', () => {
  it('assetUrl 对已带 v= 的地址原样返回（修 carousel.js 双版本参数）', () => {
    const once = assetUrl('/static/js/carousel.js');
    expect(once).toBe(`/static/js/carousel.js?v=${ASSET_VERSION}`);
    expect(assetUrl(once)).toBe(once);
    expect(assetUrl(`/static/js/a.js?v=1`)).toBe('/static/js/a.js?v=1');
    expect(assetUrl('/static/js/a.js?x=1')).toBe(`/static/js/a.js?x=1&v=${ASSET_VERSION}`);
  });
});


describe('v1.0.17 · 构建脚本不抹掉 assetUrl 守卫（AUD-001）', () => {
  it('stamp-assets.mjs 只改版本两行，不再整文件重写', () => {
    const script = readFileSync(new URL('../scripts/stamp-assets.mjs', import.meta.url), 'utf8');
    expect(script).toContain('if (existsSync(file))');
    expect(script).toContain("replace(/export const BUILD_STAMP = '[^']*';/");
    // 模板本身也带守卫，文件缺失时生成的版本同样幂等
    expect(script).toContain("if (/[?&]v=/.test(path)) return path;");
  });
});
