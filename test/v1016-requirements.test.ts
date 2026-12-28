/**
 * v1.0.16 需求测试（用户 2026-12-25 第四轮反馈，共 3 项）。
 *
 * 1. 顶部导航全站一致：点进任何版块/帖子后，其它版块仍在导航里；
 * 2. 版块标签不再放主栏顶部，改到侧栏「版块信息」下的标签卡；
 * 3. 帖子下方回复框工具栏精简（data-editor="slim"），保留加粗/斜体/链接/图片/引用/代码块。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeEnv, type TestEnv } from './admin-helpers.js';
import { loadNavForums } from '../src/routes/shared.js';
import { ForumPage } from '../src/views/forum.js';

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
  env.db.prepare("INSERT INTO forums (fid, name, visible) VALUES (3, '隐藏版块', 0)").run();
}

describe('1) 顶部导航全站一致', () => {
  it('loadNavForums 返回全部可见版块，隐藏版块不出现', () => {
    seedForums();
    const nav = loadNavForums(env.db);
    expect(nav.map((f) => f.name)).toEqual(['实用收藏', '办公']);
    expect(nav.map((f) => f.fid)).toEqual([1, 2]);
  });

  it('版块页导航包含全部版块，而不是只有当前版块', async () => {
    seedForums();
    const res = await env.app.request('/f/1');
    expect(res.status).toBe(200);
    const body = await res.text();
    // 当前版块 + 其它版块都要在顶部导航里
    expect(body).toContain('/f/1');
    expect(body).toContain('/f/2');
    expect(body).toContain('办公');
    // 隐藏版块仍然不出现在导航
    expect(body).not.toContain('隐藏版块');
  });

  it('帖子页导航同样包含全部版块', async () => {
    seedForums();
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts) VALUES (1, 1, 1, '标题', 0, 0, 1)")
      .run();
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, message, create_date) VALUES (1, 1, 1, 1, '<p>正文</p>', 0)")
      .run();
    const res = await env.app.request('/t/1');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('/f/1');
    expect(body).toContain('/f/2');
    expect(body).toContain('办公');
  });

  it('路由层不再只传当前版块（forum/thread 视图都接 navForums）', () => {
    const forumRoute = readFileSync('src/routes/forum.ts', 'utf8');
    expect(forumRoute).toMatch(/navForums:\s*loadNavForums\(db\)/);
    const threadRoute = readFileSync('src/routes/thread.ts', 'utf8');
    expect(threadRoute).toMatch(/navForums:\s*loadNavForums\(db\)/);
  });
});

describe('2) 版块标签移到侧栏', () => {
  it('版块页主栏顶部不再有 nav_tag_list 标签筛选表，侧栏有标签卡', async () => {
    seedForums();
    env.db.prepare("INSERT INTO tags (tagid, fid, name, visible) VALUES (11, 1, '教程', 1)").run();
    env.db.prepare("INSERT INTO tags (tagid, fid, name, visible) VALUES (12, 1, '公告', 1)").run();
    const res = await env.app.request('/f/1');
    const body = await res.text();
    expect(body).not.toContain('nav_tag_list');
    expect(body).toContain('card-forum-tags');
    expect(body).toContain('forum-tag-box');
    // 标签本身仍然可点
    expect(body).toContain('/tag/11');
    expect(body).toContain('教程');
    // 侧栏标签卡排在版块信息卡之后（v1.0.19 起信息卡标题就是版块名，故按 id 定位）
    const infoAt = body.indexOf('id="forum-info"');
    const tagsAt = body.indexOf('card-forum-tags');
    expect(infoAt).toBeGreaterThan(-1);
    expect(tagsAt).toBeGreaterThan(infoAt);
  });


  it('ForumPage 直接在侧栏渲染标签卡（不经路由，绕过应用级缓存）', () => {
    const html = String(
      ForumPage({
        forum: { fid: 1, name: '实用收藏', brief: '', announcement: '', orderby: 0, create_date: 0, visible: 1, icon: '' },
        page: { threads: [], total: 0, page: 1, pageCount: 0 },
        iconUrl: '/static/img/forum.png',
        digestOnly: false,
        tagsByThread: new Map(),
        allTags: [{ tagid: 11, name: '教程', style: '' } as never],
        stats: { threads: 0, replies: 0, users: 0 },
        headerLinks: [],
        two: undefined,
        navForums: [
          { fid: 1, name: '实用收藏' },
          { fid: 2, name: '办公' },
        ],
        site: { name: '论坛', description: '', keywords: '', icp: '', footer: '' },
        highlight: { enabled: false, color: '' },
      } as never),
    );
    // 标签卡在侧栏版块信息卡之后（v1.0.19 起信息卡用 id="forum-info" 定位）
    expect(html).toContain('card-forum-tags');
    expect(html.indexOf('id="forum-info"')).toBeGreaterThan(-1);
    expect(html.indexOf('card-forum-tags')).toBeGreaterThan(html.indexOf('id="forum-info"'));
    // 主栏顶部不再有标签筛选表
    expect(html).not.toContain('nav_tag_list');
    // 主导航带上两个版块
    expect(html).toContain('/f/2');
  });

  it('侧栏标签卡全量向下铺开（v1.0.18 起不再限高、不再内部滚动）', () => {
    const css = readFileSync('public/css/site.css', 'utf8');
    const block = css.slice(css.indexOf('.card-forum-tags .forum-tag-box'), css.indexOf('}', css.indexOf('.card-forum-tags .forum-tag-box')));
    expect(block).toContain('max-height: none');
    expect(block).toContain('overflow: visible');
    expect(block).not.toContain('overflow-y: auto');
    expect(block).not.toMatch(/max-height:\s*[\d.]+rem/);
  });

  it('没有标签的版块不输出标签卡（与旧版一致）', async () => {
    seedForums();
    const res = await env.app.request('/f/2');
    const body = await res.text();
    expect(body).not.toContain('card-forum-tags');
  });
});

describe('3) 回帖框工具栏精简', () => {
  it('回帖 textarea 用 data-editor="slim"（不是完整编辑器）', async () => {
    seedForums();
    env.db
      .prepare("INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, posts) VALUES (1, 1, 1, '标题', 0, 0, 1)")
      .run();
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, message, create_date) VALUES (1, 1, 1, 1, '<p>正文</p>', 0)")
      .run();
    // 回帖需要登录态，这里直接看模板渲染（未登录时提示登录），
    // 因此断言模板源码与客户端脚本契约
    const view = readFileSync('src/views/thread.tsx', 'utf8');
    const replyBlock = view.slice(view.indexOf('id="reply-message"'));
    expect(replyBlock.slice(0, 400)).toContain('data-editor="slim"');
    // 发帖/编辑页仍是完整工具栏
    const editorPage = readFileSync('src/views/post-editor.tsx', 'utf8');
    expect(editorPage).toContain('data-editor="1"');
  });

  it('客户端脚本支持 slim 变体，且只生成一组按钮（加粗/斜体/链接/图片/引用/代码块）', () => {
    const js = readFileSync('public/js/editor.js', 'utf8');
    expect(js).toContain("variant === 'slim'");
    expect(js).toContain('x-editor-toolbar-slim');
    const slimBlock = js.slice(js.indexOf('x-editor-toolbar-slim'));
    const sectionEnd = slimBlock.indexOf('return bar;');
    const section = slimBlock.slice(0, sectionEnd);
    for (const fn of ['bold', 'italic', 'actionLink', 'actionUploadImage', 'actionHeading', 'actionCode']) {
      expect(section).toContain(fn);
    }
    // 精简版不包含表格/分栏/提示框/美化框等重口味组件
    for (const heavy of ['actionTable', 'ALERT_OPTIONS', 'SWAG_OPTIONS', 'actionShortcode']) {
      expect(section).not.toContain(heavy);
    }
    // 挂载时两种 data-editor 都能被选中
    expect(js).toContain('textarea[data-editor="slim"]');
  });
});
