/**
 * 代码块增强与短代码扩展（2026-12-25）。
 *
 * 覆盖：
 * - <pre><code> 统一包成 .codeblock（语言标签 + 复制按钮 + 配色类）
 * - 语言来源：brush / language-xxx / [code=php] / 无语言（text）
 * - 短代码：[alert] [swagbox] [copy] [progress] [tabs] [card] [thread] [vc_*]
 * - 消毒后保留 data-copy 与 class，脚本不残留
 */

import { describe, expect, it } from 'vitest';
import { renderMessage } from '../src/message/render.js';
import { enhanceCodeBlocks, normalizeLang } from '../src/message/codeblock.js';

describe('代码块增强', () => {
  it('无语言 <pre><code> 包成 .codeblock，语言为「纯文本」', () => {
    const html = renderMessage({ message: '<pre><code>const a = 1;</code></pre>', doctype: 0 });
    expect(html).toContain('<div class="codeblock" data-lang="text">');
    expect(html).toContain('<span class="codeblock-lang">纯文本</span>');
    expect(html).toContain('class="codeblock-copy"');
    expect(html).toContain('<code class="language-text">const a = 1;</code>');
  });

  it('旧站 brush 写法识别语言', () => {
    const html = renderMessage({
      message: '<pre class="brush: php; gutter: false"><code>echo 1;</code></pre>',
      doctype: 0,
    });
    expect(html).toContain('data-lang="php"');
    expect(html).toContain('PHP');
    expect(html).toContain('language-php');
  });

  it('<code class="language-js"> 识别语言', () => {
    const html = renderMessage({ message: '<pre><code class="language-js">let x=1;</code></pre>', doctype: 0 });
    expect(html).toContain('data-lang="javascript"');
    expect(html).toContain('JavaScript');
  });

  it('短代码 [code=python] 识别语言', () => {
    const html = renderMessage({ message: '[code=python]print(1)[/code]', doctype: 0 });
    expect(html).toContain('data-lang="python"');
    expect(html).toContain('Python');
  });

  it('旧站通用标注 markup / wp-block-code / notion-code 的处理', () => {
    // language-markup 内容多为 hosts/命令/配置，按纯文本显示而不是按 HTML 标记着色
    const markup = renderMessage({ message: '<pre class="language-markup"><code>13.226.238.82 api.example.org</code></pre>', doctype: 0 });
    expect(markup).toContain('data-lang="text"');
    expect(markup).toContain('纯文本');
    expect(markup).not.toContain('language-markup');

    // notion-code 后面跟着真语言，要识别出 javascript
    const notion = renderMessage({ message: '<pre class="notion-code  language-javascript"><code>const a=1;</code></pre>', doctype: 0 });
    expect(notion).toContain('data-lang="javascript"');
    expect(notion).not.toContain('notion-code');

    // wp-block-code 无语言 → 纯文本，旧类名不保留
    const wp = renderMessage({ message: '<pre class="wp-block-code"><code>参数</code></pre>', doctype: 0 });
    expect(wp).toContain('data-lang="text"');
    expect(wp).not.toContain('wp-block-code');
  });

  it('未知语言回落为纯文本，不把任意字符串带进 class', () => {
    expect(normalizeLang('javascript').label).toBe('JavaScript');
    expect(normalizeLang('"><script>').lang).toBe('text');
    const html = renderMessage({ message: '<pre class="language-"><code>x</code></pre>', doctype: 0 });
    expect(html).toContain('data-lang="text"');
  });

  it('代码内文本不被改写（只增加外壳与属性）', () => {
    const raw = 'a < b && c > d\n"quoted"';
    const html = renderMessage({ message: `<pre><code>${raw.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`, doctype: 0 });
    expect(html).toContain('a &lt; b &amp;&amp; c &gt; d');
    expect(html).toContain('"quoted"');
  });

  it('复制按钮/属性通过消毒', () => {
    const html = renderMessage({ message: '<pre><code>x</code></pre>', doctype: 0 });
    expect(html).toContain('data-copy');
    expect(html).toContain('class="codeblock-copy"');
  });

  it('script 在代码块内仍被移除', () => {
    const html = renderMessage({ message: '<pre><code><script>alert(1)</script></code></pre>', doctype: 0 });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert(1)');
  });

  it('嵌套 <pre> 取外层，不吞内容', () => {
    const out = enhanceCodeBlocks('<pre>a<pre>b</pre></pre>');
    expect(out).toContain('b');
    expect(out.match(/class="codeblock"/g)?.length).toBe(1);
  });

  it('未闭合 <pre> 原样保留', () => {
    const out = enhanceCodeBlocks('<pre>未闭合');
    expect(out).toBe('<pre>未闭合');
  });

  it('未闭合 <pre> 不吞掉后面的正常代码块（AUD-030）', () => {
    const out = enhanceCodeBlocks('<pre>坏的 <pre><code>x</code></pre>');
    // 第一个 <pre> 未闭合，按字面输出；第二个正常增强
    expect(out).toContain('<pre>坏的 ');
    expect(out).toContain('class="codeblock"');
    expect(out.match(/class="codeblock"/g)?.length).toBe(1);
  });

  it('`</preview>` 不是 `</pre>`（AUD-030）', () => {
    const out = enhanceCodeBlocks('<pre><code>a</code></preview>');
    // 没有真正的结束标签 → 未闭合，原样输出，不会把 </preview> 当结束
    expect(out).toBe('<pre><code>a</code></preview>');
  });

  it('开标签引号内的 > 不算标签结束（AUD-029）', () => {
    const out = enhanceCodeBlocks('<pre data-x="a>b"><code>y</code></pre>');
    expect(out).toContain('class="codeblock"');
    expect(out).toContain('y');
  });

  it('大写 <PRE> 同样处理', () => {
    const out = enhanceCodeBlocks('<PRE><CODE>x</CODE></PRE>');
    expect(out).toContain('class="codeblock"');
  });

  it('<preview> 标签不受影响', () => {
    const out = enhanceCodeBlocks('<preview>x</preview>');
    expect(out).toBe('<preview>x</preview>');
  });
});

describe('短代码扩展（till_shortcode_pack）', () => {
  it('[alert style="danger"] 输出 alert-danger', () => {
    const html = renderMessage({ message: '[alert style="danger"]注意[/alert]', doctype: 0 });
    expect(html).toContain('<section class="alert alert-danger">注意</section>');
  });

  it('非法 style 回落 info', () => {
    const html = renderMessage({ message: '[alert style="hack"]x[/alert]', doctype: 0 });
    expect(html).toContain('alert-info');
  });

  it('[swagbox style="purple"] 输出美化框类', () => {
    const html = renderMessage({ message: '[swagbox style="purple"]<p>框</p>[/swagbox]', doctype: 0 });
    expect(html).toContain('fancy-bg-container fancy-bg-purple');
  });

  it('[copy=abc] 与 [copy]文字[/copy] 都输出复制按钮', () => {
    const a = renderMessage({ message: '[copy=abc]', doctype: 0 });
    expect(a).toContain('data-copy-text="abc"');
    expect(a).toContain('btn-copy');
    const b = renderMessage({ message: '[copy]选中文字[/copy]', doctype: 0 });
    expect(b).toContain('data-copy-text="选中文字"');
  });

  it('[progress=60] 限幅 0..100', () => {
    // 消毒器的 style 白名单不含 width 百分比写法（旧站 inline style 已扁平化），只校验文本与限幅值
    expect(renderMessage({ message: '[progress=60]', doctype: 0 })).toContain('60%');
    expect(renderMessage({ message: '[progress=999]', doctype: 0 })).toContain('100%');
    expect(renderMessage({ message: '[progress=-5]', doctype: 0 })).toContain('0%');
  });

  it('[card=标题]...[/card] 输出卡片', () => {
    const html = renderMessage({ message: '[card=标题]正文[/card]', doctype: 0 });
    expect(html).toContain('card-header');
    expect(html).toContain('标题');
    expect(html).toContain('正文');
  });

  it('[tabs] 生成标签页与面板', () => {
    const html = renderMessage({
      message: '[tabs][tabs_pane label="A"]内容A[/tabs_pane][tabs_pane label="B"]内容B[/tabs_pane][/tabs]',
      doctype: 0,
    });
    expect(html).toContain('nav-tabs');
    expect(html).toContain('tab-pane');
    expect(html).toContain('内容A');
    expect(html).toContain('内容B');
    expect(html).toContain('data-toggle="tab"');
  });

  it('[thread=12] 输出嵌入卡片链接', () => {
    const html = renderMessage({ message: '[thread=12]看看[/thread]', doctype: 0 });
    expect(html).toContain('/t/12');
    expect(html).toContain('embed-card');
  });

  it('[dashed_separator] / [vc_icon] / [vc_empty_space] 自闭合', () => {
    expect(renderMessage({ message: '[dashed_separator]', doctype: 0 })).toContain('<hr class="vc-separator"');
    expect(renderMessage({ message: '[vc_icon icon="fa fa-star"]', doctype: 0 })).toContain('fa fa-star');
    const out = renderMessage({ message: '[vc_empty_space height="50px"]', doctype: 0 });
    expect(out).toContain('height:50px');
  });

  it('[tabs] 面板里的嵌套 HTML 不被截断（AUD-028）', () => {
    const html = renderMessage({
      message:
        '[tabs][tabs_pane label="A"]<section class="card"><div class="card-body">深内容A</div></section>[/tabs_pane]' +
        '[tabs_pane label="B"]浅B[/tabs_pane][/tabs]',
      doctype: 0,
    });
    expect(html).toContain('深内容A');
    expect(html).toContain('浅B');
    expect(html).toContain('nav-tabs');
  });

  it('[tabs_pane] 未闭合时取到文末，不丢内容', () => {
    const html = renderMessage({ message: '[tabs][tabs_pane label="Only"]尾巴内容[/tabs]', doctype: 0 });
    expect(html).toContain('尾巴内容');
  });

  it('[copy] 正文里的尖括号不被当成标签吞掉（AUD-031）', () => {
    const html = renderMessage({ message: '[copy]a<b then c>d[/copy]', doctype: 0 });
    expect(html).toContain('data-copy-text="a&lt;b then c&gt;d"');
  });

  it('[copy=值]显示文字[/copy] 的复制内容取等号后的值（与旧站一致）', () => {
    const html = renderMessage({ message: '[copy=要复制]点我[/copy]', doctype: 0 });
    expect(html).toContain('data-copy-text="要复制"');
  });

  it('[thread] 无合法 tid 时保留用户写的文字（AUD-032）', () => {
    const html = renderMessage({ message: '[thread=abc]看看这个[/thread]', doctype: 0 });
    expect(html).toContain('看看这个');
  });

  it('短代码属性不能注入脚本', () => {
    const html = renderMessage({ message: '[alert style="x" onmouseover="alert(1)"]x[/alert]', doctype: 0 });
    expect(html).not.toContain('onmouseover');
    const copy = renderMessage({ message: '[copy="><script>alert(1)</script>]', doctype: 0 });
    expect(copy).not.toContain('<script');
  });
});
