import { describe, it, expect } from 'vitest';
import { ubbToHtml } from '../src/message/ubb.js';
import { renderMessage } from '../src/message/render.js';

describe('message ubb · 基础标签', () => {
  it('b/i/u/s 成对标签', () => {
    expect(ubbToHtml('[b]粗[/b]')).toBe('<b>粗</b>');
    expect(ubbToHtml('[i]斜[/i]')).toBe('<i>斜</i>');
    expect(ubbToHtml('[u]下划线[/u]')).toBe('<u>下划线</u>');
    expect(ubbToHtml('[s]删除线[/s]')).toBe('<s>删除线</s>');
  });

  it('color / size 参数', () => {
    expect(ubbToHtml('[color=red]红[/color]')).toBe('<span style="color:red">红</span>');
    expect(ubbToHtml('[color=#ff0000]红[/color]')).toBe('<span style="color:#ff0000">红</span>');
    expect(ubbToHtml('[size=3]大[/size]')).toBe('<span style="font-size:16px">大</span>');
  });

  it('color / size 参数非法时只保留文字', () => {
    expect(ubbToHtml('[color=javascript:alert(1)]文字[/color]')).toBe('文字');
    expect(ubbToHtml('[color=url(x)]文字[/color]')).toBe('文字');
    expect(ubbToHtml('[size=abc]文字[/size]')).toBe('文字');
    expect(ubbToHtml('[size=999]文字[/size]')).toBe('文字');
  });

  it('url 参数与裸 url 两种写法', () => {
    expect(ubbToHtml('[url=https://example.com]链接[/url]')).toBe('<a href="https://example.com">链接</a>');
    expect(ubbToHtml('[url]https://example.com[/url]')).toBe('<a href="https://example.com">https://example.com</a>');
    expect(ubbToHtml('[url=javascript:alert(1)]坏链接[/url]')).toBe('坏链接');
  });

  it('img 标签与相对路径', () => {
    expect(ubbToHtml('[img]upload/attach/a.jpg[/img]')).toBe('<img src="/upload/attach/a.jpg" />');
    expect(ubbToHtml('[img]https://example.com/a.png[/img]')).toBe('<img src="https://example.com/a.png" />');
  });

  it('quote / code / list / table / hr / center / right', () => {
    expect(ubbToHtml('[quote]引用[/quote]')).toBe('<blockquote>引用</blockquote>');
    expect(ubbToHtml('[code]code[/code]')).toBe('<pre><code>code</code></pre>');
    expect(ubbToHtml('[list][*]a[*]b[/list]')).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(ubbToHtml('[list=1][*]a[*]b[/list]')).toBe('<ol><li>a</li><li>b</li></ol>');
    expect(ubbToHtml('[hr]')).toBe('<hr />');
    expect(ubbToHtml('[center]中[/center]')).toBe('<div style="text-align:center">中</div>');
    expect(ubbToHtml('[right]右[/right]')).toBe('<div style="text-align:right">右</div>');
  });

  it('table 解析 | 分隔的单元格', () => {
    const out = ubbToHtml('[table]|列1|列2|\n|甲|乙|[/table]');
    expect(out).toContain('<table>');
    expect(out).toContain('<th>列1</th>');
    expect(out).toContain('<td>甲</td>');
  });

  it('标题 h1-h6', () => {
    for (let level = 1; level <= 6; level += 1) {
      expect(ubbToHtml(`[h${level}]标题[/h${level}]`)).toBe(`<h${level}>标题</h${level}>`);
    }
  });
});

describe('message ubb · 未闭合与嵌套', () => {
  it('未闭合标签原样保留，不抛异常', () => {
    const out = ubbToHtml('[b]没有闭合');
    expect(out).toBe('[b]没有闭合');
  });

  it('只闭合没有开标签时原文保留', () => {
    expect(ubbToHtml('正文[/b]')).toBe('正文[/b]');
  });

  it('嵌套标签', () => {
    expect(ubbToHtml('[b][i]粗斜[/i][/b]')).toBe('<b><i>粗斜</i></b>');
    expect(ubbToHtml('[quote][b]引[/b][/quote]')).toBe('<blockquote><b>引</b></blockquote>');
  });

  it('未知标签原样保留，不吞正文（PR-001）', () => {
    expect(ubbToHtml('[unknown]保留文字[/unknown]')).toBe('[unknown]保留文字[/unknown]');
    expect(ubbToHtml('[foo]a[/foo] 和 [bar]b[/bar]')).toBe('[foo]a[/foo] 和 [bar]b[/bar]');
  });
});

describe('message ubb · 含 script 的输入', () => {
  it('UBB 正文里的 <script> 被转义，不产生可执行标签', () => {
    const out = ubbToHtml('[b]前[/b]<script>alert(1)</script>[b]后[/b]');
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain('<b>前</b>');
    expect(out).toContain('<b>后</b>');
  });

  it('code 段内的 script 只作为文本出现', () => {
    const out = ubbToHtml('[code]<script>alert(1)</script>[/code]');
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('&lt;script&gt;');
  });

  it('事件属性与 javascript: 协议被剔除', () => {
    const out = ubbToHtml('<img src=x onerror=alert(1)>[url=javascript:alert(1)]点[/url]');
    // 原始 HTML 必须整体转义成文本：不得出现可执行标签
    expect(out).not.toMatch(/<img/i);
    // 不得出现可点击的 javascript: 链接（href="javascript:...")
    expect(out).not.toMatch(/href\s*=\s*["']?javascript:/i);
    expect(out).toContain('点');
  });

  it('异常输入不抛异常', () => {
    expect(() => ubbToHtml('[b]')).not.toThrow();
    expect(() => ubbToHtml('[url=]x[/url]')).not.toThrow();
    expect(() => ubbToHtml('[color=]x[/color]')).not.toThrow();
    expect(() => ubbToHtml('')).not.toThrow();
  });
});

describe('message ubb · renderMessage doctype=3 路径', () => {
  it('走 UBB 转换 + 消毒 + 路径归一', () => {
    const out = renderMessage({ message: '[b]粗[/b][img]upload/a.jpg[/img]', doctype: 3 });
    expect(out).toContain('<b>粗</b>');
    expect(out).toContain('src="/upload/a.jpg"');
  });

  it('doctype=1/2 纯文本分支：转义 + <br />，不展开标签', () => {
    const out1 = renderMessage({ message: '第一行\n<script>alert(1)</script>\n第二行', doctype: 1 });
    expect(out1).toContain('第一行');
    expect(out1).toContain('<br />');
    expect(out1).not.toMatch(/<script/i);
    expect(out1).toContain('&lt;script&gt;');

    const out2 = renderMessage({ message: '[b]保持原样[/b]', doctype: 2 });
    expect(out2).toBe('[b]保持原样[/b]');
  });
});
