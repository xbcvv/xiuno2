/**
 * `/static/*` 静态资源：类型映射与目录穿越防护。
 *
 * 站点样式/字体都从这里出，MIME 错了浏览器会拒载（尤其 woff2 与 js），
 * 所以这里对实际要用的扩展名逐个断言。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, type AppDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { insertAdmin } from './admin-helpers.js';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(projectRoot, 'public');

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function makeApp(): ReturnType<typeof createApp> {
  const dir = mkdtempSync(join(tmpdir(), 'xiuno2-static-'));
  const db: AppDatabase = createDb({ path: join(dir, 'xiuno2.db') });
  cleanups.push(() => {
    if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return createApp({ db, dataDir: dir, publicDir });
}

describe('GET /static/*', () => {
  it('CSS 以 text/css 直出', async () => {
    const res = await makeApp().request('/static/css/site.css');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = await res.text();
    expect(body).toContain('.icolist');
  });

  it('JS 以 text/javascript 直出（倒计时脚本）', async () => {
    const res = await makeApp().request('/static/js/countdown.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  });

  it('字体文件按各自 MIME 直出（FontAwesome 依赖）', async () => {
    const woff2 = await makeApp().request('/static/font/fontawesome-webfont.woff2');
    expect(woff2.status).toBe(200);
    expect(woff2.headers.get('content-type')).toBe('font/woff2');

    const woff = await makeApp().request('/static/font/fontawesome-webfont.woff');
    expect(woff.status).toBe(200);
    expect(woff.headers.get('content-type')).toBe('font/woff');

    const ttf = await makeApp().request('/static/font/fontawesome-webfont.ttf');
    expect(ttf.status).toBe(200);
    expect(ttf.headers.get('content-type')).toBe('font/ttf');
  });

  it('目录穿越一律 404', async () => {
    const app = makeApp();
    for (const path of ['/static/../package.json', '/static/css/../../package.json', '/static/%2e%2e/package.json']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
    }
  });
});

describe('静态资源版本串（PR-011）', () => {
  it('前台页面里每个 /static/ 引用都带 ?v=', async () => {
    const app = makeApp();
    const res = await app.request('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    const refs = [...html.matchAll(/(?:href|src)="(\/static\/[^"]*)"/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref, `缺少版本串：${ref}`).toContain('?v=');
    }
  });

  it('后台登录页同样带版本串', async () => {
    // v1.0.31：空库 /admin/login 会跳 /admin/setup，需先建管理员
    const db = createDb({ path: ':memory:' });
    insertAdmin(db);
    const dir = mkdtempSync(join(tmpdir(), 'xiuno2-static-'));
    cleanups.push(() => {
      if (db.open) db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const app = createApp({ db, dataDir: dir, publicDir });
    const res = await app.request('/admin/login');
    expect(res.status).toBe(200);
    const html = await res.text();
    const refs = [...html.matchAll(/(?:href|src)="(\/static\/[^"]*)"/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref, `缺少版本串：${ref}`).toContain('?v=');
    }
  });
});
