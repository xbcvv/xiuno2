import { describe, it, expect } from 'vitest';
import { expandShortcodes } from '../src/message/shortcodes.js';
import { renderMessage } from '../src/message/render.js';

describe('message shortcodes · 基础标签', () => {
  it('[b] 展开为 <b>', () => {
    expect(expandShortcodes('[b]粗[/b]')).toBe('<b>粗</b>');
  });

  it('[url=] 展开为链接', () => {
    expect(expandShortcodes('[url=https://example.com]链接[/url]')).toBe('<a href="https://example.com">链接</a>');
    expect(expandShortcodes('[url="/upload/a.jpg"]附件[/url]')).toBe('<a href="/upload/a.jpg">附件</a>');
  });

  it('[url=] 危险协议不生成链接，只保留文字', () => {
    const out = expandShortcodes('[url=javascript:alert(1)]点我[/url]');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/<a\s/);
    expect(out).toContain('点我');
  });

  it('color / size / center / right / quote / code', () => {
    expect(expandShortcodes('[color=#ff0000]红[/color]')).toBe('<span style="color:#ff0000">红</span>');
    expect(expandShortcodes('[size=5]大[/size]')).toBe('<span style="font-size:5px">大</span>');
    expect(expandShortcodes('[center]中[/center]')).toBe('<div style="text-align:center">中</div>');
    expect(expandShortcodes('[right]右[/right]')).toBe('<div style="text-align:right">右</div>');
    expect(expandShortcodes('[quote]引用[/quote]')).toBe('<blockquote>引用</blockquote>');
    expect(expandShortcodes('[code]代码[/code]')).toBe('<pre><code>代码</code></pre>');
  });

  it('[img] / [hr] / [table] / [list]', () => {
    expect(expandShortcodes('[img]upload/a.jpg[/img]')).toBe('<img src="upload/a.jpg" />');
    expect(expandShortcodes('[hr]')).toBe('<hr />');
    expect(expandShortcodes('[table]内容[/table]')).toBe('<table>内容</table>');
    expect(expandShortcodes('[list][*]a[/list]')).toBe('<ul><li>a</li></ul>');
  });
});

describe('message shortcodes · vc_* 系列', () => {
  it('[vc_row] 展开为容器', () => {
    expect(expandShortcodes('[vc_row]内容[/vc_row]')).toBe('<div class="vc-row">内容</div>');
  });

  it('[vc_column width="1/2"] 展开为半宽列', () => {
    expect(expandShortcodes('[vc_column width="1/2"]列[/vc_column]')).toBe(
      '<div class="vc-column" style="width:50%">列</div>',
    );
  });

  it('vc_row 嵌套 vc_column', () => {
    const out = expandShortcodes('[vc_row][vc_column width="1/2"]左[/vc_column][vc_column width="1/2"]右[/vc_column][/vc_row]');
    expect(out).toContain('<div class="vc-row">');
    expect(out.match(/class="vc-column"/g)?.length).toBe(2);
    expect(out).toContain('width:50%');
  });

  it('非法 width 不生成 style', () => {
    const out = expandShortcodes('[vc_column width="expression(alert(1))"]列[/vc_column]');
    expect(out).not.toMatch(/expression/i);
    expect(out).toContain('<div class="vc-column">列</div>');
  });
});

describe('message shortcodes · 网盘卡片', () => {
  it('展开为卡片（标题 + 下载链接 + 提取码）', () => {
    const out = expandShortcodes('[netdisk title="资源名" url="https://pan.baidu.com/s/abc" code="1234"]');
    expect(out).toContain('class="netdisk-card"');
    expect(out).toContain('资源名');
    expect(out).toContain('href="https://pan.baidu.com/s/abc"');
    expect(out).toContain('1234');
  });

  it('网盘链接为 javascript: 时不生成链接', () => {
    const out = expandShortcodes('[netdisk title="资源" url="javascript:alert(1)" code="x"]');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('资源');
  });

  it('标题中的 HTML 被转义', () => {
    const out = expandShortcodes('[netdisk title="<script>alert(1)</script>" url="https://example.com"]');
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('&lt;script&gt;');
  });
});

describe('message shortcodes · 未知/未闭合/异常', () => {
  it('未知 [foo] 原样保留（PR-001）', () => {
    expect(expandShortcodes('[foo]原样[/foo]')).toBe('[foo]原样[/foo]');
    expect(expandShortcodes('前[bar attr="x"]后[/bar]尾')).toBe('前[bar attr="x"]后[/bar]尾');
  });

  it('未闭合标签原样保留', () => {
    expect(expandShortcodes('[b]没有闭合')).toBe('[b]没有闭合');
    expect(expandShortcodes('[vc_row]未闭合')).toBe('[vc_row]未闭合');
  });

  it('不带任何短代码的正文原样返回', () => {
    expect(expandShortcodes('<p>普通 HTML 正文</p>')).toBe('<p>普通 HTML 正文</p>');
    expect(expandShortcodes('')).toBe('');
  });

  it('同名嵌套正确配对', () => {
    expect(expandShortcodes('[b]外 [b]内[/b] 外[/b]')).toBe('<b>外 <b>内</b> 外</b>');
  });

  it('短代码输出进入消毒：script 不残留', () => {
    const out = renderMessage({ message: '<p>[b]前[/b]</p><script>alert(1)</script>', doctype: 0 });
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('<b>前</b>');
  });

  it('渲染器最终输出走路径归一', () => {
    const out = renderMessage({ message: '[img]upload/a.jpg[/img]', doctype: 0 });
    expect(out).toContain('src="/upload/a.jpg"');
  });
});
