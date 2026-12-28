import { describe, it, expect } from 'vitest';
import { sanitizeHtmlFragment } from '../src/message/sanitize.js';
import { renderMessage } from '../src/message/render.js';
import { SAMPLE_POSTS } from './fixtures/sample-posts.js';

describe('message sanitize · XSS 向量', () => {
  it('剔除 <script> 并保留正文', () => {
    const out = sanitizeHtmlFragment('<p>正文一</p><script>alert(1)</script><p>正文二</p>');
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toContain('alert(1)');
    expect(out).toContain('正文一');
    expect(out).toContain('正文二');
  });

  it('剔除 <img onerror>，保留 img 标签与 src', () => {
    const out = sanitizeHtmlFragment('<p>图片</p><img src="upload/a.jpg" onerror="alert(1)">');
    expect(out).not.toMatch(/onerror/i);
    expect(out).toContain('<img');
    expect(out).toContain('upload/a.jpg');
    expect(out).toContain('图片');
  });

  it('剔除 <a href="javascript:">，保留链接文字', () => {
    const out = sanitizeHtmlFragment('<a href="javascript:alert(1)">点我</a>');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('点我');
    expect(out).not.toContain('<a ');
  });

  it('剔除 <a href="data:text/html">', () => {
    const out = sanitizeHtmlFragment('<a href="data:text/html,<script>alert(1)</script>">危险链接</a>');
    expect(out).not.toMatch(/data:text\/html/i);
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('危险链接');
  });

  it('剔除 <iframe srcdoc>，且 iframe 仍可保留安全 src', () => {
    const out = sanitizeHtmlFragment(
      '<iframe srcdoc="<script>alert(1)</script>"></iframe><iframe src="https://example.com/e" width="560" height="314"></iframe>',
    );
    expect(out).not.toMatch(/srcdoc/i);
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('src="https://example.com/e"');
  });

  it('剔除 iframe allowscriptaccess 与危险协议', () => {
    const out = sanitizeHtmlFragment('<iframe src="javascript:alert(1)" allowscriptaccess="always"></iframe>');
    expect(out).not.toMatch(/allowscriptaccess/i);
    expect(out).not.toMatch(/javascript:/i);
  });

  it('剔除 style="behavior:url()" 等危险 CSS，保留白名单样式', () => {
    const out = sanitizeHtmlFragment('<p style="behavior:url(xss.htc); color: red; text-align: center">样式</p>');
    expect(out).not.toMatch(/behavior/i);
    expect(out).not.toMatch(/url\(/i);
    expect(out).toContain('color:red');
    expect(out).toContain('text-align:center');
    expect(out).toContain('样式');
  });

  it('剔除 style 中的 expression() / position 等白名单外属性', () => {
    const out = sanitizeHtmlFragment('<div style="width:expression(alert(1)); position:fixed; background-color: red">块</div>');
    expect(out).not.toMatch(/expression/i);
    expect(out).not.toMatch(/position/i);
    expect(out).toContain('background-color:red');
    expect(out).toContain('块');
  });

  it('剔除 <svg onload>，正文不丢', () => {
    const out = sanitizeHtmlFragment('<p>前文</p><svg onload="alert(1)"><text>向量</text></svg><p>后文</p>');
    expect(out).not.toMatch(/<svg/i);
    expect(out).not.toMatch(/onload/i);
    expect(out).toContain('前文');
    expect(out).toContain('后文');
  });

  it('剔除 <math> / <object> / <embed> 危险标签', () => {
    const out = sanitizeHtmlFragment(
      '<math><mtext>x</mtext></math><object data="x.swf"></object><embed src="x.swf">',
    );
    expect(out).not.toMatch(/<math/i);
    expect(out).not.toMatch(/<object/i);
    expect(out).not.toMatch(/<embed/i);
  });

  it('数值型属性做范围校验：width 0-4096、height 0-80000、size -10..10、border 0-10', () => {
    expect(sanitizeHtmlFragment('<img src="a.jpg" width="99999">')).toContain('width="4096"');
    expect(sanitizeHtmlFragment('<img src="a.jpg" height="999999">')).toContain('height="80000"');
    expect(sanitizeHtmlFragment('<font size="99">大</font>')).toContain('size="10"');
    expect(sanitizeHtmlFragment('<table border="99"><tr><td>x</td></tr></table>')).toContain('border="10"');
    expect(sanitizeHtmlFragment('<img src="a.jpg" width="abc">')).not.toMatch(/width=/);
  });

  it('白名单外标签只丢标签、不吞正文', () => {
    const out = sanitizeHtmlFragment('<marquee>滚动文字</marquee><custom-tag>自定义</custom-tag>');
    expect(out).not.toMatch(/marquee/i);
    expect(out).not.toMatch(/custom-tag/i);
    expect(out).toContain('滚动文字');
    expect(out).toContain('自定义');
  });

  it('保留白名单内的标签与属性', () => {
    const out = sanitizeHtmlFragment(
      '<p><a href="https://example.com" target="_blank" title="t">链接</a><strong>粗</strong><em>斜</em></p>',
    );
    expect(out).toContain('<a href="https://example.com" target="_blank" title="t">链接</a>');
    expect(out).toContain('<strong>粗</strong>');
    expect(out).toContain('<em>斜</em>');
  });

  it('脱敏样本 3 条均可渲染且不含未消毒内容', () => {
    for (const post of SAMPLE_POSTS) {
      const html = renderMessage({ message: post.message, doctype: post.doctype });
      expect(html.length).toBeGreaterThan(0);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/onerror/i);
    }
  });
});
