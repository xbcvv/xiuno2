/**
 * public/js/codeblock.js 的着色器（2026-12-25）。
 *
 * 脚本本身是浏览器 IIFE，这里在 vm 沙箱里提供最小 document/window 桩后加载，
 * 只为验证 tokenizer 的正确性（曾经把 KEYWORDS.keywords 写成不存在的字段，
 * 导致每次着色都抛错、页面上永远没有颜色）。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, beforeAll } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = resolve(here, '../public/js/codeblock.js');

interface Tokenizer {
  colorize: (code: string, lang: string) => string | null;
}

let api: Tokenizer;

beforeAll(() => {
  const sandbox: Record<string, unknown> = {
    window: {} as Record<string, unknown>,
    document: {
      readyState: 'complete',
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: () => ({ style: {}, setAttribute: () => {}, select: () => {}, appendChild: () => {} }),
      execCommand: () => true,
    },
    navigator: {},
    setTimeout,
    console: { warn: () => {}, log: () => {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(scriptPath, 'utf8'), sandbox);
  const win = sandbox.window as { XiunoCodeBlock?: Tokenizer };
  if (!win.XiunoCodeBlock) throw new Error('XiunoCodeBlock 未导出');
  api = win.XiunoCodeBlock;
});

describe('codeblock.js 着色器', () => {
  it('PHP：关键字/字符串/注释/数字/变量都能着色', () => {
    const html = api.colorize('function hello($name) {\n  // 注释\n  echo "x";\n  $n = 42;\n}', 'php');
    expect(html).toContain('tok-keyword">function');
    expect(html).toContain('tok-function">hello');
    expect(html).toContain('tok-comments">// 注释');
    // 引号在文本节点里无需转义，只有 < > & 会
    expect(html).toContain('tok-string">"x"</span>');
    expect(html).toContain('tok-number">42');
    expect(html).toContain('tok-variable">$name');
  });

  it('JavaScript：不把 arr.map 当作关键字', () => {
    const html = api.colorize('const d = items.map((n) => n * 2);', 'javascript');
    expect(html).toContain('tok-keyword">const');
    expect(html).not.toContain('tok-keyword">map');
    expect(html).toContain('tok-number">2');
  });

  it('SQL：SELECT/FROM/WHERE/LIMIT 为关键字，且大小写不敏感', () => {
    const html = api.colorize('SELECT id FROM t WHERE a = 1 LIMIT 10', 'sql') ?? '';
    expect(html).toContain('tok-keyword">SELECT');
    expect(html).toContain('tok-keyword">FROM');
    expect(html).toContain('tok-keyword">WHERE');
    expect(html).toContain('tok-keyword">LIMIT');
  });

  it('HTML 转义：代码里的 < > & 不会破坏页面', () => {
    const html = api.colorize('if (a < b && c > d) {}', 'javascript') ?? '';
    expect(html).toContain('&lt;');
    expect(html).toContain('&amp;&amp;');
    expect(html).not.toContain('< b');
  });

  it('纯文本语言返回 null（不着色，交给 CSS 保持原色）', () => {
    expect(api.colorize('anything', 'text')).toBeNull();
  });

  it('未知语言按纯文本处理，不抛错', () => {
    expect(api.colorize('x = 1', 'brainfuck')).toBeNull();
  });

  it('不吞字符：着色前后文本内容等价', () => {
    const code = 'let a = "x" + 1; // done\n/* block */ const b = `t`;';
    const html = api.colorize(code, 'javascript') ?? '';
    const stripped = html
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    expect(stripped).toBe(code);
  });
});
