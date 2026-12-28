/**
 * v1.0.20 前台渲染测试：精华 / 置顶 / 标题高亮在列表与帖子页上的实际输出。
 *
 * 断言的是**渲染结果**而不是数据层：图标类名、title 提示、内联颜色、以及
 * 「高亮总开关关闭后不再上色」这条线上行为。
 */

import { describe, it, expect } from 'vitest';
import { HomePage } from '../src/views/home.js';
import { HIGHLIGHT_OFF, type HighlightStyle } from '../src/views/layout.js';
import type { HomeData, ThreadListRow } from '../src/repo.js';

const SITE = { name: 'wfvv', description: '', keywords: '' };

const HHIGHLIGHT: HighlightStyle = { enabled: true, color: '' };
const OFF: HighlightStyle = { enabled: false, color: '' };

/**
 * 开高亮但**不注入**旧版全站统一色（`HighlightStyle.color` 为空即不写 `.hl{}`），
 * 这样页面里出现的任何 `class="hl"` 都只可能由主题自身 hlight 触发。
 */
const LEGACY_OFF: HighlightStyle = { enabled: true, color: '' };

function thread(overrides: Partial<ThreadListRow>): ThreadListRow {
  return {
    tid: 1,
    fid: 1,
    uid: 1,
    subject: '标题',
    create_date: 1_700_000_000,
    last_date: 1_700_000_100,
    views: 0,
    posts: 0,
    top: 0,
    digest: 0,
    hlight: '',
    hlight_bold: 0,
    username: 'alice',
    ...overrides,
  };
}

const DATA: HomeData = {
  forums: [{ fid: 1, name: '实用收藏', brief: '', announcement: '', orderby: 0, create_date: 0, visible: 1, icon: '' }],
  iconGroups: [],
  headerLinks: [],
  friendlinks: [],
};

function render(threads: ThreadListRow[], highlight: HighlightStyle = HHIGHLIGHT): string {
  return String(
    HomePage({
      data: DATA,
      threads: { threads, total: threads.length, page: 1, pageCount: 1, pageSize: 20 },
      digestOnly: false,
      stats: { threads: threads.length, replies: 0, users: 1 },
      forumNames: new Map([[1, '实用收藏']]),
      site: SITE,
      highlight,
    } as never),
  );
}

describe('列表项：精华 / 置顶 / 高亮', () => {
  it('全局置顶 3 用 icon-top-3，版块置顶 1 用 icon-top-1，带中文 title', () => {
    const html = render([thread({ top: 3, subject: '全局' }), thread({ tid: 2, top: 1, subject: '版块' })]);
    expect(html).toContain('<i class="icon-top-3" title="全局置顶"></i>');
    expect(html).toContain('<i class="icon-top-1" title="版块置顶"></i>');
  });

  it('未置顶不输出置顶图标', () => {
    const html = render([thread({ top: 0 })]);
    expect(html).not.toContain('icon-top-');
  });

  it('精华 1–3 各自输出对应图标与 title', () => {
    const html = render([
      thread({ tid: 1, digest: 1 }),
      thread({ tid: 2, digest: 2 }),
      thread({ tid: 3, digest: 3 }),
    ]);
    expect(html).toContain('icon-digest-1" title="一级精华"');
    expect(html).toContain('icon-digest-2" title="二级精华"');
    expect(html).toContain('icon-digest-3" title="三级精华"');
  });

  it('标题颜色以内联 style 输出，并带 hl 类', () => {
    const html = render([thread({ hlight: '#FF0000' })]);
    expect(html).toContain('class="hl" style="color:#FF0000"');
  });

  it('高亮总开关关闭时不输出 hl 类与颜色', () => {
    const html = render([thread({ hlight: '#FF0000' })], OFF);
    expect(html).not.toContain('style="color:#FF0000"');
    const link = html.match(new RegExp('<a [^>]*href="/t/1">标题</a>'))?.[0] ?? '';
    expect(link).toBe('<a href="/t/1">标题</a>');
  });

  it('旧插件遗留的档位数字不会被当作颜色输出', () => {
    const html = render([thread({ hlight: '3' })], LEGACY_OFF);
    expect(html).not.toContain('style="color:3"');
    // 取出标题链接本身判断：非法颜色既不能带出内联色、也不能带出 hl 类
    const link = html.match(new RegExp('<a [^>]*href="/t/1">标题</a>'))?.[0] ?? '';
    expect(link).toBe('<a href="/t/1">标题</a>');
  });

  it('加粗：hlight_bold=1 时输出 font-weight:700', () => {
    const html = render([thread({ hlight: '#FF0000', hlight_bold: 1 })]);
    expect(html).toContain('class="hl" style="color:#FF0000;font-weight:700"');
  });

  it('旧档位 1–5：按 highlight.conf 取色与字重（线上 tid 5/7 的 hlight=\'1\' 显示为红色粗体）', () => {
    const withLegacy: HighlightStyle = {
      enabled: true,
      color: '',
      legacy: [
        { color: '#FF0000', weight: 700 },
        { color: '#0000FF', weight: 700 },
        { color: '#00FF00', weight: 400 },
        { color: '#636363', weight: 700 },
        { color: '#337AB7', weight: 400 },
      ],
    };
    const html = render([thread({ hlight: '1' })], withLegacy);
    expect(html).toContain('class="hl" style="color:#FF0000;font-weight:700"');
    // 未配置 legacy 时同一份数据不上色
    const plain = render([thread({ hlight: '1' })]);
    expect(plain).not.toContain('style="color:#FF0000');
  });

  it('兜底样式：HIGHLIGHT_OFF 常量仍是关闭态', () => {
    expect(HIGHLIGHT_OFF.enabled).toBe(false);
  });
});
