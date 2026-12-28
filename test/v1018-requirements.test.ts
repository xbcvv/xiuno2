/**
 * v1.0.18 需求测试：
 *
 * 1. 前台版块页侧栏标签卡**不限高、不内部滚动**，标签全量向下铺开（用户 2026-12-26 反馈）；
 * 2. 后台「新建/编辑版块」弹窗里的标签表**自带滚动条（滑块）**，表头吸顶；
 * 3. 弹窗整体可滚动到最底部 —— 弹窗高度用视口单位封顶（不再依赖 max-height:100% 的百分比），
 *    并补上 Bootstrap 4 的 `body.modal-open` 锁滚类（缺它时 `.modal-open .modal{overflow-y:auto}` 不生效）。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

function seedForums(): void {
  env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (1, '实用收藏', 1)").run();
  env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (2, '办公', 1)").run();
}

/** 给版块挂 20 个标签（贴近线上「实用收藏」的规模） */
function seedManyTags(fid: number, n = 20): void {
  const stmt = env.db.prepare("INSERT INTO tags (tagid, fid, name, visible, rank) VALUES (?, ?, ?, 1, ?)");
  for (let i = 1; i <= n; i += 1) {
    stmt.run(100 + i, fid, `标签${i}`, i);
  }
}

function cssBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return '';
  return css.slice(start, css.indexOf('}', start));
}

describe('1) 前台侧栏标签卡全量铺开', () => {
  it('标签卡不再限高、不再内部滚动', () => {
    const css = readFileSync(new URL('../public/css/site.css', import.meta.url), 'utf8');
    const block = cssBlock(css, '.card-forum-tags .forum-tag-box');
    expect(block).not.toBe('');
    expect(block).toContain('max-height: none');
    expect(block).toContain('overflow: visible');
    expect(block).not.toMatch(/overflow-y:\s*auto/);
    expect(block).not.toMatch(/max-height:\s*[\d.]+rem/);
  });

  it('版块页/标签页不再带「可滚动查看」提示，20 个标签全部输出', async () => {
    seedForums();
    seedManyTags(1, 20);
    const client = new TestClient(env);
    for (const path of ['/f/1', '/tag/101']) {
      const html = await (await client.get(path)).text();
      expect(html).toContain('card-forum-tags');
      expect(html).not.toContain('标签较多时可滚动查看');
      // 全量铺开：最后一个标签也要在 HTML 里（不靠滚动才拿得到）
      expect(html).toContain('标签20');
    }
  });
});

describe('2) 后台版块弹窗：标签表自带滚动条', () => {
  it('标签表包在 .forum-tags-scroll 滚动区里，表头在滚动区内', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    seedManyTags(1, 20);
    const html = await (await client.get('/admin/forums?edit=1')).text();
    expect(html).toContain('forum-tags-scroll');
    const scrollAt = html.indexOf('forum-tags-scroll');
    const tableAt = html.indexOf('<table', scrollAt);
    const tbodyAt = html.indexOf('id="forum-tag-list"', scrollAt);
    expect(tableAt).toBeGreaterThan(scrollAt);
    expect(tbodyAt).toBeGreaterThan(tableAt);
    // 关闭标签区滚动 div 之后才是「新增/编辑标签」表单
    const closeAt = html.indexOf('forum-tags-empty', scrollAt);
    expect(closeAt).toBeGreaterThan(tbodyAt);
  });

  it('后台样式给标签区限高 + 纵向滚动，表头吸顶', () => {
    const layoutSrc = readFileSync(new URL('../src/views/admin/layout.tsx', import.meta.url), 'utf8');
    const block = cssBlock(layoutSrc, '.forum-tags-scroll{');
    expect(block).toContain('overflow-y:auto');
    expect(block).toMatch(/max-height:\s*[\d.]+vh/);
    expect(layoutSrc).toContain('.forum-tags-scroll thead th{position:sticky');
  });
});

describe('3) 后台弹窗可滚到最底部', () => {
  it('弹窗高度用视口单位封顶，不再用 max-height:100%', () => {
    const layoutSrc = readFileSync(new URL('../src/views/admin/layout.tsx', import.meta.url), 'utf8');
    expect(layoutSrc).toContain('.modal-content{max-height:calc(100vh - 4rem)');
    expect(layoutSrc).not.toContain('.modal-content{max-height:100%');
    const body = cssBlock(layoutSrc, '.modal-body{');
    expect(body).toContain('overflow-y:auto');
    expect(body).toContain('min-height:0');
  });

  it('弹窗开关补 body.modal-open（Bootstrap 4 靠它开启 .modal 内滚动）', async () => {
    const { client } = await setupFirstAdmin(env);
    seedForums();
    // 这三页的弹窗脚本随页面输出（链接页弹窗只在友链选项卡渲染，改查源码）
    for (const path of ['/admin/forums', '/admin/carousels', '/admin/accounts']) {
      const html = await (await client.get(path)).text();
      expect(html).toContain("document.body.classList.toggle('modal-open'");
    }
    const linksSrc = readFileSync(new URL('../src/views/admin/links.tsx', import.meta.url), 'utf8');
    expect(linksSrc).toContain("document.body.classList.toggle('modal-open'");
  });
});
