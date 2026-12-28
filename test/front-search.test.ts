/**
 * 搜索（TASK-XIUNO2-005 E 节）。
 *
 * 覆盖：标题/正文命中、空 q 不报错、% 与 _ 按字面量匹配、标题高亮走 JSX 分段且不破坏转义、
 * 分页与非法页码 404、关键词截断 50 字符。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { makeEnv, TestClient, type TestEnv } from './admin-helpers.js';
import { SEARCH_EMPTY_TEXT, SEARCH_HINT_TEXT } from '../src/views/search.js';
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

/** 去掉高亮标签后的纯文本（用于断言内容，高亮断言仍看原始 HTML） */
function plain(html: string): string {
  return html.replace(/<\/?mark>/g, '');
}

function seedForum(e: TestEnv): void {
  e.db.prepare('INSERT INTO forums (fid, name, brief, orderby, create_date) VALUES (?, ?, ?, ?, ?)').run(1, '综合', '', 1, 0);
}

function insertThread(
  e: TestEnv,
  tid: number,
  subject: string,
  message = '<p>普通正文内容</p>',
  lastDate = 1700000000 + tid,
): void {
  e.db
    .prepare('INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(tid, 1, 1, subject, lastDate, lastDate, 1);
  e.db
    .prepare('INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(tid * 10, tid, 1, 1, lastDate, 0, message);
}

/** 基础语料：标题命中 / 正文命中 / 含 % 与 _ 的标题 / 含尖括号的标题 */
function seedCorpus(e: TestEnv): void {
  seedForum(e);
  insertThread(e, 10, '标题命中关键词苹果', '<p>无关正文</p>', 1700003000);
  insertThread(e, 11, '无关键词标题', '<p>正文包含苹果</p>', 1700002000);
  insertThread(e, 12, '限定 100% 折扣', '<p>无关正文</p>', 1700001000);
  insertThread(e, 13, 'under_score 测试', '<p>无关正文</p>', 1700000500);
  insertThread(e, 14, '<script>alert(1)</script> 恶意标题', '<p>无关正文</p>', 1700000100);
}

describe('GET /search', () => {
  it('命中标题与正文（标题命中排在前面，按 last_date 降序）', async () => {
    const e = env();
    seedCorpus(e);

    const res = await new TestClient(e).get('/search?q=%E8%8B%B9%E6%9E%9C'); // 苹果
    expect(res.status).toBe(200);
    const body = await res.text();

    const text = plain(body);
    expect(text).toContain('标题命中关键词苹果');
    expect(text).toContain('无关键词标题');
    expect(text).not.toContain('限定 100% 折扣');
    expect(text.indexOf('标题命中关键词苹果')).toBeLessThan(text.indexOf('无关键词标题'));

    // 只高亮标题：命中标题出现一次 <mark>，正文命中的那条标题里没有 mark
    expect(body.split('<mark>苹果</mark>').length - 1).toBe(1);
  });

  it('q 为空 → 200 显示搜索框与提示，不报错', async () => {
    const e = env();
    seedCorpus(e);
    const client = new TestClient(e);

    for (const path of ['/search', '/search?q=', '/search?q=%20%20']) {
      const res = await client.get(path);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain(SEARCH_HINT_TEXT);
      expect(body).toContain('name="q"');
      expect(body).not.toContain('TypeError');
    }
  });

  it('无结果时显示空状态文案', async () => {
    const e = env();
    seedCorpus(e);
    const body = await (await new TestClient(e).get('/search?q=zzz-no-such-word')).text();
    expect(body).toContain(SEARCH_EMPTY_TEXT);
  });

  it('`%` 与 `_` 被当作字面量（LIKE 转义 + ESCAPE）', async () => {
    const e = env();
    seedCorpus(e);
    const client = new TestClient(e);

    // 搜 100% 命中「限定 100% 折扣」
    const percent = await (await client.get('/search?q=100%25')).text();
    expect(plain(percent)).toContain('限定 100% 折扣');
    expect(percent).toContain('<mark>100%</mark>');

    // 搜 100_ 不命中（_ 是字面量下划线，不是单字符通配符）
    const underscore = await (await client.get('/search?q=100_')).text();
    expect(underscore).toContain(SEARCH_EMPTY_TEXT);
    expect(underscore).not.toContain('限定 100% 折扣');

    // 只搜 % 不把全站都搜出来
    const onlyPercent = await (await client.get('/search?q=%25')).text();
    expect(plain(onlyPercent)).toContain('限定 100% 折扣');
    expect(plain(onlyPercent)).not.toContain('标题命中关键词苹果');

    // 只搜 _ 只命中 under_score
    const onlyUnderscore = await (await client.get('/search?q=_')).text();
    expect(plain(onlyUnderscore)).toContain('under_score 测试');
    expect(plain(onlyUnderscore)).not.toContain('标题命中关键词苹果');
  });

  it('搜索词含 <script> 时输出被转义，高亮不破坏转义', async () => {
    const e = env();
    seedCorpus(e);
    const client = new TestClient(e);

    const res = await client.get('/search?q=%3Cscript%3E');
    expect(res.status).toBe(200);
    const body = await res.text();

    // 原始 <script> 不得出现（标题、输入框回显都必须转义）
    expect(body).not.toContain('<script>');
    expect(body).toContain('&lt;script&gt;');
    // 命中片段被包进 <mark>，但仍是转义后的文本
    expect(body).toContain('<mark>&lt;script&gt;</mark>');
  });

  it('搜索词 `script` 命中标题中的两处，尖括号仍保持转义', async () => {
    const e = env();
    seedCorpus(e);
    const body = await (await new TestClient(e).get('/search?q=script')).text();

    expect(body).not.toContain('<script>');
    expect(body).not.toContain('<script>alert');
    expect(body).toContain('&lt;<mark>script</mark>&gt;');
  });

  it('分页 20 条/页，且非法页码 → 404', async () => {
    const e = env();
    seedForum(e);
    for (let i = 1; i <= 25; i += 1) {
      insertThread(e, 200 + i, `分页搜索词-${String(i).padStart(2, '0')}`, '<p>正文</p>', 1700000000 + i);
    }
    const client = new TestClient(e);

    const page1 = await (await client.get('/search?q=%E5%88%86%E9%A1%B5%E6%90%9C%E7%B4%A2%E8%AF%8D')).text();
    expect(page1).toContain('共 25 条结果');
    expect(plain(page1)).toContain('分页搜索词-25');
    expect(plain(page1)).not.toContain('分页搜索词-01');
    expect(page1).toContain('href="/search?q=%E5%88%86%E9%A1%B5%E6%90%9C%E7%B4%A2%E8%AF%8D&amp;page=2"');

    const page2 = await (await client.get('/search?q=%E5%88%86%E9%A1%B5%E6%90%9C%E7%B4%A2%E8%AF%8D&page=2')).text();
    expect(plain(page2)).toContain('分页搜索词-01');
    expect(plain(page2)).toContain('分页搜索词-05');
    expect(plain(page2)).not.toContain('分页搜索词-25');

    expect((await client.get('/search?q=abc&page=abc')).status).toBe(404);
    expect((await client.get('/search?q=abc&page=0')).status).toBe(404);
    expect((await client.get('/search?q=abc&page=-2')).status).toBe(404);
  });

  it('q 超过 50 字符时截断到 50', async () => {
    const e = env();
    seedForum(e);
    const longQuery = 'c'.repeat(60);
    const body = await (await new TestClient(e).get(`/search?q=${longQuery}`)).text();
    expect(body).toContain(`value="${'c'.repeat(50)}"`);
    expect(body).not.toContain(`value="${'c'.repeat(51)}"`);
  });

  it('搜索结果列表同样展示标签徽标', async () => {
    const e = env();
    seedForum(e);
    e.db.prepare('INSERT INTO tags (tagid, name, tag_cate, count) VALUES (?, ?, ?, ?)').run(1, '技术', 0, 0);
    insertThread(e, 10, '带标签的搜索结果');
    e.db.prepare('INSERT INTO thread_tags (tid, tagid) VALUES (?, ?)').run(10, 1);

    const body = await (await new TestClient(e).get('/search?q=%E5%B8%A6%E6%A0%87%E7%AD%BE')).text();
    expect(body).toContain('href="/tag/1"');
    expect(body).toContain('技术');
  });

  it('搜索页同样受阅读权限约束（guestRead=false 时游客 302）', async () => {
    const e = env();
    seedCorpus(e);
    writeSetting(e.db, 'read.guestRead', '0');

    const res = await new TestClient(e).get('/search?q=abc');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login?next=%2Fsearch%3Fq%3Dabc');
  });
});
