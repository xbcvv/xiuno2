import { describe, it, expect } from 'vitest';
import { renderMessage } from '../src/message/render.js';
import { expandShortcodes } from '../src/message/shortcodes.js';
import { ubbToHtml } from '../src/message/ubb.js';

/**
 * 审计回归（TASK-XIUNO2-002 · AUD-001~009）。
 * 这些用例全部不依赖 data/fixtures 夹具，任何机器上都能跑。
 */
describe('audit regressions', () => {
  describe('AUD-001 属性不得双重转义', () => {
    it('带 & 的 URL 只转义一次', () => {
      const out = renderMessage({ message: '<a href="https://example.com/?a=1&b=2">q</a>', doctype: 0 });
      expect(out).toContain('href="https://example.com/?a=1&amp;b=2"');
      expect(out).not.toMatch(/&amp;amp;/);
    });

    it('style 中的引号字体名完整保留', () => {
      const out = renderMessage({ message: '<span style="font-family:&quot;Times New Roman&quot;">x</span>', doctype: 0 });
      expect(out).toContain('Times New Roman');
      expect(out).not.toMatch(/&amp;amp;/);
    });

    it('alt 里的 & 只转义一次', () => {
      const out = renderMessage({ message: '<img src="upload/a.jpg" alt="Tom & Jerry">', doctype: 0 });
      expect(out).toContain('alt="Tom &amp; Jerry"');
      expect(out).not.toMatch(/&amp;amp;/);
    });
  });

  describe('AUD-002 UBB 不得重复转义', () => {
    it('[url=...] 带 & 的查询串只转义一次', () => {
      const out = renderMessage({ message: '[url=https://x.com/?a=1&b=2]x[/url]', doctype: 3 });
      expect(out).toContain('href="https://x.com/?a=1&amp;b=2"');
      expect(out).not.toMatch(/&amp;amp;/);
    });
  });

  describe('AUD-003 未闭合标签不得平方级扫描', () => {
    it('1MB 未闭合 [b] 渲染 < 500ms', () => {
      const input = '[b]'.repeat(333333);
      const start = Date.now();
      renderMessage({ message: input, doctype: 0 });
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(500);
    });

    it('1MB 未闭合 [b]（doctype=3）渲染 < 500ms', () => {
      const input = '[b]'.repeat(333333);
      const start = Date.now();
      renderMessage({ message: input, doctype: 3 });
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(500);
    });
  });

  describe('AUD-004 img 的 data: 只允许位图', () => {
    it('data:text/html 被剔除', () => {
      const out = renderMessage({ message: '<img src="data:text/html;base64,PHNjcmlwdD4=">', doctype: 0 });
      expect(out).not.toContain('data:text/html');
    });

    it('data:image/png 保留', () => {
      const out = renderMessage({ message: '<img src="data:image/png;base64,iVBORw0KGgo=">', doctype: 0 });
      expect(out).toContain('data:image/png');
    });
  });

  describe('AUD-005 短代码属性必须转义', () => {
    it('expandShortcodes 输出不含裸属性注入', () => {
      const out = expandShortcodes('[url=https://x"onmouseover="alert(1)]t[/url]');
      expect(out).not.toMatch(/onmouseover="alert\(1\)"/);
      expect(out).toContain('&quot;');
    });
  });

  describe('AUD-006 文本型容器不吞正文', () => {
    it('textarea 标签被丢弃但内容保留', () => {
      const out = renderMessage({ message: '<p>前</p><textarea>正文内容</textarea><p>后</p>', doctype: 0 });
      expect(out).toContain('正文内容');
      expect(out).not.toMatch(/<textarea/i);
    });

    it('header/ins 等未知标签只丢标签不丢文本（DEC-010 三案例）', () => {
      expect(renderMessage({ message: '<header><h1>WARP相关</h1></header>', doctype: 0 })).toContain('WARP相关');
      expect(renderMessage({ message: '<strong>coreutils-<ins>base64</ins></strong>', doctype: 0 })).toContain('coreutils-base64');
    });
  });

  describe('AUD-007 代码区与属性内不展开短代码', () => {
    it('pre/code 内的 [b] 字面保留', () => {
      const out = renderMessage({ message: '<pre><code>[b]x[/b]</code></pre>', doctype: 0 });
      expect(out).toContain('[b]x[/b]');
    });

    it('标签属性内的 [b] 不展开', () => {
      const out = renderMessage({ message: '<a title="[b]x[/b]" href="#">t</a>', doctype: 0 });
      expect(out).toContain('title="[b]x[/b]"');
    });

    it('短代码 list 支持 [*]', () => {
      expect(expandShortcodes('[list][*]a[*]b[/list]')).toBe('<ul><li>a</li><li>b</li></ul>');
    });
  });

  describe('AUD-008 UBB 同名嵌套正确配对', () => {
    it('[b][b]x[/b][/b] → <b><b>x</b></b>', () => {
      expect(ubbToHtml('[b][b]x[/b][/b]')).toBe('<b><b>x</b></b>');
    });

    it('[code] 内不解析 UBB', () => {
      const out = ubbToHtml('[code][b]x[/b][/code]');
      expect(out).toContain('[b]x[/b]');
    });
  });

  describe('AUD-010 混合 HTML + 短代码不得平方级', () => {
    it('700KB 混合输入 < 500ms', () => {
      const input = '<br>'.repeat(70000) + '[b]'.repeat(70000);
      const start = Date.now();
      renderMessage({ message: input, doctype: 0 });
      expect(Date.now() - start).toBeLessThan(500);
    });

    it('2MB 混合输入 < 1000ms', () => {
      const input = '<br>'.repeat(200000) + '[b]'.repeat(200000);
      const start = Date.now();
      renderMessage({ message: input, doctype: 0 });
      expect(Date.now() - start).toBeLessThan(1000);
    });
  });

  describe('AUD-011 未闭合外层不连累内在成对标签', () => {
    it('[b]a[b]b[/b] 内层仍展开', () => {
      expect(expandShortcodes('[b]a[b]b[/b]')).toBe('[b]a<b>b</b>');
    });

    it('[b]x[/b][b]y[b]z[/b] 各自正确', () => {
      expect(expandShortcodes('[b]x[/b][b]y[b]z[/b]')).toBe('<b>x</b>[b]y<b>z</b>');
    });
  });

  describe('AUD-012 代码区在所有路径都不展开', () => {
    it('短代码 [code] 内不展开（doctype=0）', () => {
      expect(renderMessage({ message: '[code][b]x[/b][/code]', doctype: 0 })).toContain('[b]x[/b]');
    });

    it('短代码内嵌 HTML <code> 且用 [/code] 关闭时也不展开，且终止符已转换', () => {
      const out = renderMessage({ message: '[quote]<code>[b]x[/b][/code][/quote]', doctype: 0 });
      expect(out).toContain('[b]x[/b]');
      expect(out).not.toContain('<b>x</b>');
      // AUD-017：字面 [/code] 必须转成 </code>，不得泄漏
      expect(out).not.toContain('[/code]');
      expect(out).toContain('</code>');
    });
  });

  describe('AUD-013 导出 API 拒绝协议相对 URL', () => {
    it('//evil 与 /\\evil 都不生成链接', () => {
      expect(expandShortcodes('[url=//evil.example]x[/url]')).not.toContain('href');
      expect(expandShortcodes('[url=/\\evil.example]x[/url]')).not.toContain('href');
    });

    it('正常相对路径不受影响', () => {
      expect(expandShortcodes('[url=/upload/a.zip]x[/url]')).toContain('href="/upload/a.zip"');
    });
  });

  describe('AUD-014 未闭合 code 类 token 不得平方级', () => {
    it('[code] x 200000 渲染 < 500ms', () => {
      const start = Date.now();
      renderMessage({ message: '[code]'.repeat(200000), doctype: 0 });
      expect(Date.now() - start).toBeLessThan(500);
    });

    it('<code> x 100000 与 <pre> x 100000 同达标', () => {
      let t = Date.now();
      renderMessage({ message: '<code>'.repeat(100000), doctype: 0 });
      expect(Date.now() - t).toBeLessThan(500);
      t = Date.now();
      renderMessage({ message: '<pre>'.repeat(100000), doctype: 0 });
      expect(Date.now() - t).toBeLessThan(500);
    });
  });

  describe('AUD-015 裸 < 不吞后续短代码', () => {
    it('x < [b]y[/b] 仍展开', () => {
      expect(expandShortcodes('x < [b]y[/b]')).toBe('x < <b>y</b>');
    });

    it('quote 内的裸 < 不影响后续展开', () => {
      const out = renderMessage({ message: '[quote]a < b[/quote][b]after[/b]', doctype: 0 });
      expect(out).toContain('<blockquote>');
      expect(out).toContain('<b>after</b>');
    });
  });

  describe('AUD-016 超深嵌套不丢正文', () => {
    it('1001 层短代码嵌套后正文仍在', () => {
      const out = renderMessage({ message: '[b]'.repeat(1001) + '核心' + '[/b]'.repeat(1001), doctype: 0 });
      expect(out).toContain('核心');
    });

    it('1001 层 UBB 嵌套后正文仍在', () => {
      const out = renderMessage({ message: '[b]'.repeat(1001) + '核心' + '[/b]'.repeat(1001), doctype: 3 });
      expect(out).toContain('核心');
    });

    it('上限以内正常展开', () => {
      expect(renderMessage({ message: '[b]x[/b]', doctype: 0 })).toBe('<b>x</b>');
    });
  });

  describe('AUD-017 混写终止符转换', () => {
    it('<code>…[/code] 与 <pre>…[/pre] 不泄漏字面终止符', () => {
      const codeHtml = renderMessage({ message: '<code>示例[/code]', doctype: 0 });
      expect(codeHtml).toContain('示例');
      expect(codeHtml).not.toContain('[/code]');
      expect(codeHtml).toBe('<code>示例</code>');

      const preHtml = renderMessage({ message: '<pre>示例[/pre]', doctype: 0 });
      expect(preHtml).toContain('<div class="codeblock"');
      expect(preHtml).toContain('示例');
      expect(preHtml).not.toContain('[/pre]');
    });
  });

  describe('AUD-018 UBB 层未闭合 [code] 不得平方级', () => {
    it('d3 [code] x 200000 < 500ms', () => {
      const start = Date.now();
      renderMessage({ message: '[code]'.repeat(200000), doctype: 3 });
      expect(Date.now() - start).toBeLessThan(500);
    });
  });

  describe('AUD-019 成对代码块不得平方级', () => {
    it('d0 <code>x</code> x 100000 < 500ms', () => {
      const start = Date.now();
      renderMessage({ message: '<code>x</code>'.repeat(100000), doctype: 0 });
      expect(Date.now() - start).toBeLessThan(500);
    });

    it('d3 [code]x[/code] x 50000 线性（<3000ms；平方级会超过 60s，阈值只防退化不卡机器抖动）', () => {
      const start = Date.now();
      renderMessage({ message: '[code]x[/code]'.repeat(50000), doctype: 3 });
      expect(Date.now() - start).toBeLessThan(3000);
    });

    it('扩大 4 倍规模耗时不超过 6 倍（仍是线性，不是平方级）', () => {
      const small = Date.now();
      renderMessage({ message: '[code]x[/code]'.repeat(12500), doctype: 3 });
      const smallMs = Math.max(1, Date.now() - small);
      const big = Date.now();
      renderMessage({ message: '[code]x[/code]'.repeat(50000), doctype: 3 });
      const bigMs = Date.now() - big;
      expect(bigMs).toBeLessThan(smallMs * 6 + 200);
    });
  });
});
