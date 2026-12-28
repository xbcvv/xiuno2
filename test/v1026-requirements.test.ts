/**
 * 1.0.26 验收：链接/友链弹窗化、站点媒体目录（`/media/*`）、旧 `/img` 运营图迁移。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import {
  LEGACY_IMG_MARKER,
  MEDIA_MIGRATION_MARKER,
  migrateLegacyImg,
  migrateMediaLayout,
} from '../src/db/media-migration.js';
import { loadConfig } from '../src/config.js';
import { isMediaUrl, mediaUrl, rewriteLegacyMediaUrl } from '../src/storage.js';
import { PNG_1X1, TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

describe('站点媒体目录', () => {
  it('配置默认 mediaDir = <dataDir>/media，可用 MEDIA_DIR 覆盖', () => {
    const base = loadConfig({}, { dataDir: '/tmp/x' });
    expect(base.mediaDir).toBe('/tmp/x/media');
    const custom = loadConfig({ MEDIA_DIR: '/mnt/assets/xiuno2/' }, { dataDir: '/tmp/x' });
    expect(custom.mediaDir).toBe('/mnt/assets/xiuno2');
  });

  it('URL 前缀与 DB 值改写只针对运营子目录', () => {
    expect(mediaUrl('icon/202612/a.png')).toBe('/media/icon/202612/a.png');
    expect(isMediaUrl('/media/icon/a.png')).toBe(true);
    expect(isMediaUrl('/upload/attach/a.png')).toBe(false);

    expect(rewriteLegacyMediaUrl('/img/nav/a.png')).toBe('/media/nav/a.png');
    expect(rewriteLegacyMediaUrl('/img/banner/202612/a.png')).toBe('/media/banner/202612/a.png');
    // 历史站内图片不属于运营图，保持原样
    expect(rewriteLegacyMediaUrl('/img/NAS/dsm_96.png')).toBe('/img/NAS/dsm_96.png');
    expect(rewriteLegacyMediaUrl('/img/0-logo.png')).toBe('/img/0-logo.png');
  });
});

describe('旧版 /img 运营图迁移到 mediaDir', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'xiuno2-media-'));
    mkdirSync(join(root, 'data', 'img', 'nav'), { recursive: true });
    mkdirSync(join(root, 'data', 'img', 'banner', '202612'), { recursive: true });
    writeFileSync(join(root, 'data', 'img', 'nav', 'abc123.png'), 'PNGNAV');
    // banner/carousel 在旧布局里本来就带 YYYYMM 子目录
    mkdirSync(join(root, 'data', 'img', 'banner', '202611'), { recursive: true });
    writeFileSync(join(root, 'data', 'img', 'banner', '202611', 'banner-1.png'), 'PNGBANNER');
    // 历史站内图片：不应被搬迁，也不应被改写
    writeFileSync(join(root, 'data', 'img', '0-logo.png'), 'LOGO');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('复制图标/横幅到 media/<kind>/<YYYYMM>，并改写 DB 里的运营图路径', () => {
    const db = createDb({ path: join(root, 'data', 'xiuno2.db') });
    try {
      db.prepare(
        `INSERT INTO links (slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
         VALUES ('home_panel', 0, 'A', 'https://a.example', '/img/nav/abc123.png', 0, 0, '_blank', 1, 0)`,
      ).run();
      db.prepare(
        `INSERT INTO links (slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
         VALUES ('home_panel', 0, 'B', 'https://b.example', '/img/NAS/dsm_96.png', 0, 0, '_blank', 1, 0)`,
      ).run();
      db.prepare(
        `INSERT INTO carousels (title, image, url, sort, visible, create_date)
         VALUES ('C', '/img/carousel/202611/carousel-9.png', '', 0, 1, 0)`,
      ).run();

      const mediaDir = join(root, 'media');
      const result = migrateMediaLayout(db, join(root, 'data'), mediaDir, { now: new Date(2026, 11, 26) });
      expect(result.ran).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.copied).toBe(2);

      // 文件到位：icon 无月份段 → media/icon/<月>/；banner 自带 202611 → media/banner/<月>/202611/
      expect(readFileSync(join(mediaDir, 'icon', '202612', 'abc123.png'), 'utf8')).toBe('PNGNAV');
      expect(readFileSync(join(mediaDir, 'banner', '202612', '202611', 'banner-1.png'), 'utf8')).toBe(
        'PNGBANNER',
      );
      expect(existsSync(join(mediaDir, MEDIA_MIGRATION_MARKER))).toBe(true);

      // DB 只改写运营图，历史 /img/NAS 保持原样
      const rows = db.prepare('SELECT title, icon FROM links ORDER BY title').all() as Array<{
        title: string;
        icon: string;
      }>;
      expect(rows[0]!.icon).toBe('/media/icon/202612/abc123.png');
      expect(rows[1]!.icon).toBe('/img/NAS/dsm_96.png');

      // 轮播已有月份目录：URL 必须与磁盘一致，不能出现 /202612/202611 双段丢失
      const carousel = db.prepare('SELECT image FROM carousels').get() as { image: string };
      expect(carousel.image).toBe('/media/banner/202612/202611/carousel-9.png');
    } finally {
      db.close();
    }
  });

  it('幂等：有标记文件时第二次调用直接跳过', () => {
    const db = createDb({ path: join(root, 'data', 'xiuno2.db') });
    try {
      const mediaDir = join(root, 'media');
      const first = migrateMediaLayout(db, join(root, 'data'), mediaDir);
      expect(first.ran).toBe(true);
      const second = migrateMediaLayout(db, join(root, 'data'), mediaDir);
      expect(second.ran).toBe(false);
      expect(second.copied).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('1.0.28 历史图片整体搬迁到 media/icon/legacy', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'xiuno2-legacy-'));
    mkdirSync(join(root, 'data', 'img', 'NAS'), { recursive: true });
    writeFileSync(join(root, 'data', 'img', 'NAS', 'dsm_96.png'), 'DSM');
    writeFileSync(join(root, 'data', 'img', '0-logo.png'), 'LOGO');
    mkdirSync(join(root, 'data', 'img', 'avatar'), { recursive: true });
    writeFileSync(join(root, 'data', 'img', 'avatar', 'default.png'), 'AVATAR');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('整棵 img/ 复制到 media/icon/legacy/，DB 引用改写为 /media/icon/legacy/...', () => {
    const db = createDb({ path: join(root, 'data', 'xiuno2.db') });
    try {
      db.prepare(
        `INSERT INTO links (slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
         VALUES ('home_panel', 0, 'NAS', 'https://nas.example', '/img/NAS/dsm_96.png', 0, 0, '_blank', 1, 0)`,
      ).run();
      const mediaDir = join(root, 'media');
      const res = migrateLegacyImg(db, join(root, 'data'), mediaDir);

      expect(res.ran).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.copied).toBe(3);
      expect(res.rewritten).toBe(1);

      expect(readFileSync(join(mediaDir, 'icon', 'legacy', 'NAS', 'dsm_96.png'), 'utf8')).toBe('DSM');
      expect(readFileSync(join(mediaDir, 'icon', 'legacy', '0-logo.png'), 'utf8')).toBe('LOGO');
      expect(
        readFileSync(join(mediaDir, 'icon', 'legacy', 'avatar', 'default.png'), 'utf8'),
      ).toBe('AVATAR');
      expect(existsSync(join(mediaDir, LEGACY_IMG_MARKER))).toBe(true);

      const link = db.prepare('SELECT icon FROM links LIMIT 1').get() as { icon: string };
      expect(link.icon).toBe('/media/icon/legacy/NAS/dsm_96.png');
    } finally {
      db.close();
    }
  });

  it('settings 里的站点 logo 与默认头像同步改写', () => {
    const db = createDb({ path: join(root, 'data', 'xiuno2.db') });
    try {
      db.prepare("INSERT INTO settings (key, value) VALUES ('site.image', '/img/0-logo.png')").run();
      db.prepare("INSERT INTO settings (key, value) VALUES ('avatar.default', '/img/avatar/default.png')").run();
      migrateLegacyImg(db, join(root, 'data'), join(root, 'media'));
      const rows = db.prepare('SELECT key, value FROM settings ORDER BY key').all() as Array<{
        key: string;
        value: string;
      }>;
      expect(rows[0]!.value).toBe('/media/icon/legacy/avatar/default.png');
      expect(rows[1]!.value).toBe('/media/icon/legacy/0-logo.png');
    } finally {
      db.close();
    }
  });

  it('幂等：第二次调用跳过', () => {
    const db = createDb({ path: join(root, 'data', 'xiuno2.db') });
    try {
      const mediaDir = join(root, 'media');
      expect(migrateLegacyImg(db, join(root, 'data'), mediaDir).ran).toBe(true);
      const second = migrateLegacyImg(db, join(root, 'data'), mediaDir);
      expect(second.ran).toBe(false);
      expect(second.copied).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('/media/* 静态直出', () => {
  it('放在 mediaDir 下的文件可通过 /media/ 访问，/img/ 路由已下线', async () => {
    const mediaDir = join(env.dataDir, 'media');
    mkdirSync(join(mediaDir, 'icon', '202612'), { recursive: true });
    writeFileSync(join(mediaDir, 'icon', '202612', 'i.png'), 'PNGDATA');

    const ok = await env.app.request('/media/icon/202612/i.png');
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('PNGDATA');

    const legacy = await env.app.request('/img/nav/i.png');
    expect(legacy.status).toBe(404);
  });
});

describe('后台链接管理弹窗化（1.0.26）', () => {
  async function ready(): Promise<TestClient> {
    const { client } = await setupFirstAdmin(env);
    return client;
  }

  it('顶部导航：新增走弹窗，页面无页内表单卡片', async () => {
    const client = await ready();
    const html = await (await client.get('/admin/links?slot=header')).text();
    const tableEnd = html.indexOf('</table>');
    expect(html).toContain('id="link-modal"');
    expect(html).toContain('data-link-new="1"');
    expect(html).toContain('href="/admin/links?slot=header&amp;new=1"');
    // 页内不再有「新增链接」卡片标题式表单
    if (tableEnd > -1) expect(html.slice(tableEnd)).not.toContain('id="hdr-title"');
  });

  it('?new=1 时顶部导航弹窗默认打开', async () => {
    const client = await ready();
    const html = await (await client.get('/admin/links?slot=header&new=1')).text();
    expect(html).toContain('modal fade show');
  });

  it('友情链接：新增/编辑都在弹窗内，页面下方无常驻表单', async () => {
    const client = await ready();
    const html = await (await client.get('/admin/links?slot=friendlink')).text();
    expect(html).toContain('id="friendlink-modal"');
    expect(html).toContain('data-friendlink-new="1"');
    expect(html).not.toContain('id="friendlink-form"');
    // 表单仍在弹窗内部
    const modalPos = html.indexOf('id="friendlink-modal"');
    const formPos = html.indexOf('action="/admin/links/friendlink"');
    expect(formPos).toBeGreaterThan(modalPos);
  });

  it('图标上传支持 AJAX（Accept: application/json 返回 URL，不跳转）', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin/links');
    const png = PNG_1X1;
    const form = new FormData();
    form.append('_csrf', token);
    form.append('slot', 'home_panel');
    form.append('icon', new File([new Uint8Array(png)], 'x.png', { type: 'image/png' }));
    const res = await client.request('/admin/links/upload-icon', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: form,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; url?: string };
    expect(body.ok).toBe(true);
    expect(body.url).toMatch(/^\/media\/icon\/\d{6}\/[0-9a-f]{16}\.png$/);
  });

  it('会话失效时上传请求返回 302 跳登录页（前端按状态码提示重新登录）', async () => {
    // 1.0.28：AJAX 请求会话失效时直接 401 JSON（不再 302 到登录页让 fetch 跟随拿到 HTML）
    const res = await env.app.request('/admin/links/upload-icon', {
      method: 'POST',
      headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest' },
      body: (() => {
        const form = new FormData();
        form.append('_csrf', 'dummy');
        form.append('slot', 'home_panel');
        form.append('icon', new File([new Uint8Array(PNG_1X1)], 't.png', { type: 'image/png' }));
        return form;
      })(),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('登录');
  });

  it('普通表单请求（非 AJAX）会话失效仍 302 跳登录页', async () => {
    const res = await env.app.request('/admin/links/upload-icon', {
      method: 'POST',
      redirect: 'manual',
      body: (() => {
        const form = new FormData();
        form.append('_csrf', 'dummy');
        form.append('slot', 'home_panel');
        return form;
      })(),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('CSRF 失败时返回纯文本 403（前端按 403 提示刷新重试）', async () => {
    const { client } = await setupFirstAdmin(env);
    // 已登录但表单带错误 token
    const form = new FormData();
    form.append('_csrf', 'wrong-token');
    form.append('slot', 'home_panel');
    form.append('icon', new File([new Uint8Array(PNG_1X1)], 't.png', { type: 'image/png' }));
    const res = await client.request('/admin/links/upload-icon', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: form,
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.error).toContain('CSRF');
  });

  it('弹窗脚本对非 JSON 响应有兜底（读文本 + 状态码分支）', async () => {
    const { client } = await setupFirstAdmin(env);
    const html = await (await client.get('/admin/links?slot=home_panel')).text();
    expect(html).toContain('res.text().then(function (text)');
    expect(html).toContain("result.status === 413");
    expect(html).toContain('图标不能超过 2MB，请压缩后再上传');
    expect(html).toContain('登录已失效');
    expect(html).toContain("result.status === 403");
    // 1.0.28：必须显式要求 JSON，否则 fetch 默认 Accept: */* 会拿到 302 后的整页 HTML（HTTP 200）
    expect(html).toContain("accept: 'application/json'");
  });
});
