import { describe, it, expect } from 'vitest';
import { normalizeHtmlUrls, normalizeUrl } from '../src/message/urls.js';

describe('message urls · normalizeUrl', () => {
  it('upload/ 相对路径补前导斜杠', () => {
    expect(normalizeUrl('upload/attach/202401/a.jpg')).toBe('/upload/attach/202401/a.jpg');
  });

  it('img/ 相对路径补前导斜杠', () => {
    expect(normalizeUrl('img/a.png')).toBe('/img/a.png');
  });

  it('./upload/ 与 ./img/ 同样归一', () => {
    expect(normalizeUrl('./upload/attach/a.jpg')).toBe('/upload/attach/a.jpg');
    expect(normalizeUrl('./img/a.png')).toBe('/img/a.png');
  });

  it('../upload/ 归一（防御性）', () => {
    expect(normalizeUrl('../upload/a.jpg')).toBe('/upload/a.jpg');
  });

  it('已是绝对路径不变', () => {
    expect(normalizeUrl('/upload/attach/202401/a.jpg')).toBe('/upload/attach/202401/a.jpg');
    expect(normalizeUrl('/img/a.png')).toBe('/img/a.png');
  });

  it('http:// 与 https:// 不变', () => {
    expect(normalizeUrl('http://example.com/a.jpg')).toBe('http://example.com/a.jpg');
    expect(normalizeUrl('https://example.com/upload/a.jpg')).toBe('https://example.com/upload/a.jpg');
  });

  it('data:image 不变', () => {
    expect(normalizeUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('其它相对路径不变', () => {
    expect(normalizeUrl('other/a.jpg')).toBe('other/a.jpg');
    expect(normalizeUrl('attachment/upload/x')).toBe('attachment/upload/x');
  });

  it('大小写目录也识别', () => {
    expect(normalizeUrl('Upload/a.jpg')).toBe('/Upload/a.jpg');
  });
});

describe('message urls · normalizeHtmlUrls', () => {
  it('处理 src / href / poster 三种属性', () => {
    const html =
      '<p><img src="upload/a.jpg"><a href="upload/b.pdf">附件</a><video poster="img/p.png"></video></p>';
    const out = normalizeHtmlUrls(html);
    expect(out).toContain('src="/upload/a.jpg"');
    expect(out).toContain('href="/upload/b.pdf"');
    expect(out).toContain('poster="/img/p.png"');
  });

  it('已是绝对路径与 http 的引用不动', () => {
    const html = '<img src="/upload/a.jpg"><img src="http://example.com/b.jpg"><a href="https://example.com/c">c</a>';
    expect(normalizeHtmlUrls(html)).toBe(html);
  });

  it('单引号属性也处理', () => {
    expect(normalizeHtmlUrls("<img src='upload/a.jpg'>")).toBe('<img src="/upload/a.jpg">');
  });

  it('文本节点的内容不被误改', () => {
    const html = '<p>路径 upload/a.jpg 只是说明文字</p><img src="upload/a.jpg">';
    const out = normalizeHtmlUrls(html);
    expect(out).toContain('<p>路径 upload/a.jpg 只是说明文字</p>');
    expect(out).toContain('src="/upload/a.jpg"');
  });

  it('空字符串与无标签输入安全返回', () => {
    expect(normalizeHtmlUrls('')).toBe('');
    expect(normalizeHtmlUrls('纯文本')).toBe('纯文本');
  });

  it('./upload 与 ./img 归一', () => {
    expect(normalizeHtmlUrls('<img src="./upload/a.jpg"><img src="./img/b.png">')).toBe(
      '<img src="/upload/a.jpg"><img src="/img/b.png">',
    );
  });
});
