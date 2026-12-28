/**
 * 首页友情链接（TASK-XIUNO2-005 D 节）。
 *
 * 覆盖：空表不渲染区块、顺序按 sort DESC/id ASC、javascript: 链接被过滤、名称转义。
 */

import { describe, it, expect, afterEach } from 'vitest';
import { makeEnv, TestClient, type TestEnv } from './admin-helpers.js';
import { FRIENDLINK_TITLE } from '../src/views/home.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function env(): TestEnv {
  const e = makeEnv();
  cleanups.push(e.cleanup);
  return e;
}

function insertFriendLink(e: TestEnv, id: number, name: string, url: string, sort: number): void {
  e.db
    .prepare('INSERT INTO friendlinks (id, name, url, sort, create_date) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, url, sort, 0);
}

describe('首页友情链接', () => {
  it('空表不渲染「友情链接」区块', async () => {
    const e = env();
    const body = await (await new TestClient(e).get('/')).text();
    expect(body).not.toContain(FRIENDLINK_TITLE);
    expect(body).not.toContain('class="friendlinks"');
  });

  it('按 sort 降序（同 sort 按 id 升序）渲染', async () => {
    const e = env();
    insertFriendLink(e, 1, '低优先级', 'https://low.example.com', 1);
    insertFriendLink(e, 2, '高优先级', 'https://high.example.com', 100);
    insertFriendLink(e, 3, '中优先级甲', 'https://mid-a.example.com', 50);
    insertFriendLink(e, 4, '中优先级乙', 'https://mid-b.example.com', 50);

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).toContain(FRIENDLINK_TITLE);
    expect(body).toContain('href="https://high.example.com"');

    const iHigh = body.indexOf('高优先级');
    const iMidA = body.indexOf('中优先级甲');
    const iMidB = body.indexOf('中优先级乙');
    const iLow = body.indexOf('低优先级');
    expect(iHigh).toBeGreaterThan(-1);
    expect(iHigh).toBeLessThan(iMidA);
    expect(iMidA).toBeLessThan(iMidB);
    expect(iMidB).toBeLessThan(iLow);
  });

  it('javascript: 链接被过滤（回落 #），不出现可执行协议', async () => {
    const e = env();
    insertFriendLink(e, 1, '正常站点', 'https://ok.example.com', 10);
    insertFriendLink(e, 2, '恶意站点', 'javascript:alert(1)', 5);
    insertFriendLink(e, 3, '数据协议', 'data:text/html,<script>alert(1)</script>', 1);

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).toContain('href="https://ok.example.com"');
    expect(body).not.toContain('javascript:');
    expect(body).not.toContain('data:text/html');
    expect(body).toContain('恶意站点');
    expect(body).toContain('href="#"');
  });

  it('友链名称里的 HTML 被转义', async () => {
    const e = env();
    insertFriendLink(e, 1, '<script>alert(1)</script>', 'https://ok.example.com', 1);

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('站内相对路径与 https 链接都保留，协议相对地址回落 #', async () => {
    const e = env();
    insertFriendLink(e, 1, '站内', '/t/10', 3);
    insertFriendLink(e, 2, '协议相对', '//evil.example.com/x', 2);
    insertFriendLink(e, 3, '普通 http', 'http://plain.example.com', 1);

    const body = await (await new TestClient(e).get('/')).text();
    expect(body).toContain('href="/t/10"');
    expect(body).toContain('href="http://plain.example.com"');
    expect(body).not.toContain('//evil.example.com');
  });
});
