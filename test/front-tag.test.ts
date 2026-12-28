/**
 * 标签页与列表标签展示（TASK-XIUNO2-005 C 节）。
 *
 * 覆盖：标签页列表、分页、不存在/非法页码 404、帖子页展示标签、列表 +N 折叠。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { makeEnv, TestClient, type TestEnv } from './admin-helpers.js';
import { writeSetting } from '../src/settings.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function env(): TestEnv {
  const e = makeEnv();
  cleanups.push(e.cleanup);
  return e;
}

function seedForum(e: TestEnv): void {
  e.db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
}

function insertThread(e: TestEnv, tid: number, subject: string, lastDate = 1700000000 + tid): void {
  e.db
    .prepare(
      'INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(tid, 1, 1, subject, lastDate, lastDate, 0);
  e.db
    .prepare('INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(tid * 10, tid, 1, 1, lastDate, 0, '<p>正文</p>');
}

function insertTag(e: TestEnv, tagid: number, name: string, fid = 1): void {
  // v1.0.14 起标签按版块隔离：默认挂到 seedForum 建的 fid=1
  e.db.prepare('INSERT INTO tags (tagid, name, fid, tag_cate, count) VALUES (?, ?, ?, ?, ?)').run(tagid, name, fid, 0, 0);
}

function tagThread(e: TestEnv, tid: number, tagid: number): void {
  e.db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (?, ?)').run(tid, tagid);
}

describe('GET /tag/:tagid 标签页', () => {
  it('展示该标签下的主题，且不含其他主题', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    insertTag(e, 2, '生活');
    insertThread(e, 10, '技术主题甲');
    insertThread(e, 11, '生活主题乙');
    tagThread(e, 10, 1);
    tagThread(e, 11, 2);

    const res = await new TestClient(e).get('/tag/1');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('技术');
    expect(body).toContain('技术主题甲');
    expect(body).not.toContain('生活主题乙');
  });

  it('分页 20 条：第 1 页 20 条、第 2 页 5 条，带上一页/下一页', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    for (let i = 1; i <= 25; i += 1) {
      const tid = 100 + i;
      insertThread(e, tid, `分页主题-${String(i).padStart(2, '0')}`);
      tagThread(e, tid, 1);
    }

    const client = new TestClient(e);
    const page1 = await (await client.get('/tag/1')).text();
    expect(page1).toContain('共 25 个主题');
    // 按 last_date 降序：第 1 页是最新的 20 条（i=25..6），第 2 页是剩下的 5 条（i=5..1）
    expect(page1).toContain('分页主题-25');
    expect(page1).not.toContain('分页主题-01');
    expect(page1).toContain('href="/tag/1?page=2"');

    const page2 = await (await client.get('/tag/1?page=2')).text();
    expect(page2).toContain('分页主题-01');
    expect(page2).toContain('分页主题-05');
    expect(page2).not.toContain('分页主题-25');
    expect(page2).toContain('href="/tag/1"');
  });

  it('标签不存在 / tagid 非数字 / 页码非法 → 404', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    const client = new TestClient(e);

    expect((await client.get('/tag/999')).status).toBe(404);
    expect((await client.get('/tag/abc')).status).toBe(404);
    expect((await client.get('/tag/1?page=abc')).status).toBe(404);
    expect((await client.get('/tag/1?page=0')).status).toBe(404);
    expect((await client.get('/tag/1?page=-1')).status).toBe(404);
  });
});

describe('帖子页 / 列表页的标签展示', () => {
  it('帖子页展示所属标签并链接到标签页；无标签时不渲染标签区块', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    insertTag(e, 2, '生活');
    insertThread(e, 10, '带标签的帖子');
    insertThread(e, 11, '没有标签的帖子');
    tagThread(e, 10, 1);
    tagThread(e, 10, 2);

    const client = new TestClient(e);
    const withTags = await (await client.get('/t/10')).text();
    expect(withTags).toContain('href="/tag/1"');
    expect(withTags).toContain('href="/tag/2"');
    expect(withTags).toContain('技术');
    expect(withTags).toContain('生活');

    const without = await (await client.get('/t/11')).text();
    expect(without).not.toContain('href="/tag/');
    expect(without).not.toContain('class="tags"');
  });

  it('列表页每条主题最多展示 3 个标签，超出显示 +N', async () => {
    const e = env();
    seedForum(e);
    for (let tagid = 1; tagid <= 4; tagid += 1) insertTag(e, tagid, `标签${tagid}`);
    insertThread(e, 10, '多标签主题');
    for (let tagid = 1; tagid <= 4; tagid += 1) tagThread(e, 10, tagid);

    const body = await (await new TestClient(e).get('/f/1')).text();
    // 前 3 个标签以徽标展示，第 4 个折叠为 +1
    // 注意：版块页顶部的标签筛选行（A：全部 + 各标签）会列出全部标签，
    // 所以这里按「徽标」限定作用域，判断的是列表项内的标签数量。
    expect(body).toContain('badge-pill badge-secondary" href="/tag/1"');
    expect(body).toContain('badge-pill badge-secondary" href="/tag/2"');
    expect(body).toContain('badge-pill badge-secondary" href="/tag/3"');
    expect(body).not.toContain('badge-pill badge-secondary" href="/tag/4"');
    expect(body).toContain('>+1<');
    // 无高亮时不输出空 class 属性
    expect(body).not.toContain('class=""');
  });

  it('标签页列表同样展示标签徽标', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    insertTag(e, 2, '生活');
    insertThread(e, 10, '技术主题甲');
    tagThread(e, 10, 1);
    tagThread(e, 10, 2);

    const body = await (await new TestClient(e).get('/tag/1')).text();
    expect(body).toContain('href="/tag/2"');
  });

  it('标签页同样受阅读权限约束（guestRead=false 时游客 302）', async () => {
    const e = env();
    seedForum(e);
    insertTag(e, 1, '技术');
    writeSetting(e.db, 'read.guestRead', '0');

    const res = await new TestClient(e).get('/tag/1');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?next=%2Ftag%2F1');
  });
});
