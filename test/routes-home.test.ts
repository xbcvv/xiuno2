import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, type AppDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { HOME_EMPTY_TEXT } from '../src/views/home.js';

function makeDb(): { db: AppDatabase; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'xiuno2-home-'));
  const db = createDb({ path: join(dir, 'xiuno2.db') });
  return {
    db,
    cleanup: () => {
      if (db.open) db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe('GET / 首页', () => {
  it('空库返回 200 且含空状态文案', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain(HOME_EMPTY_TEXT);
    // 空状态不应把异常堆栈暴露给用户
    expect(body).not.toMatch(/TypeError|undefined/);
  });

  it('插入 2 条 link 后按 group_id 分组渲染', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    db.prepare('INSERT INTO link_groups (id, title, sort) VALUES (?, ?, ?)').run(1, 'NAS程序', 100);
    db.prepare('INSERT INTO link_groups (id, title, sort) VALUES (?, ?, ?)').run(2, '常用网站', 90);
    db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
    db.prepare(
      `INSERT INTO links (id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(1, 'home_panel', 1, '群晖', 'https://nas.example.com', '/img/NAS/dsm.png', 100, 5, '_blank', 1, 1700000000);
    db.prepare(
      `INSERT INTO links (id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(2, 'home_panel', 2, '文档', 'https://docs.example.com', 'img/nav/doc.png', 90, 3, '_blank', 1, 1700000000);
    // 首页主题列表非空：避免「空状态文案」混进断言（该文案同时用于图标墙与主题列表）
    db.prepare(
      'INSERT INTO threads (tid, fid, uid, subject, create_date, last_date) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(1, 1, 0, '首条主题', 1700000000, 1700000000);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/');
    expect(res.status).toBe(200);
    const body = await res.text();

    // 两个分区标题都在，且各自包含自己的链接
    expect(body).toContain('NAS程序');
    expect(body).toContain('常用网站');
    expect(body).toContain('群晖');
    expect(body).toContain('文档');
    // 相对 icon 路径被归一
    expect(body).toContain('src="/img/nav/doc.png"');

    // 分组顺序：sort 大的在前（NAS程序 在 常用网站 之前）
    expect(body.indexOf('NAS程序')).toBeLessThan(body.indexOf('常用网站'));

    // 未分组/不可见链接不出现
    expect(body).not.toContain(HOME_EMPTY_TEXT);
  });

  it('不可见链接与 header 槽位不进入图标墙', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    db.prepare('INSERT INTO link_groups (id, title, sort) VALUES (?, ?, ?)').run(1, '分区', 10);
    db.prepare(
      `INSERT INTO links (id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(1, 'home_panel', 1, '隐藏项', 'https://hidden.example.com', '', 10, 0, '_blank', 0, 0);
    db.prepare(
      `INSERT INTO links (id, slot, group_id, title, url, icon, sort, clicks, target, visible, create_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(2, 'header', 0, '顶部导航', 'https://nav.example.com', '', 10, 0, '_blank', 1, 0);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const body = await (await app.request('/')).text();

    expect(body).not.toContain('隐藏项');
    expect(body).toContain('顶部导航');
  });
});
