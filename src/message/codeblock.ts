/**
 * 代码块增强（旧站 xn_syntax_hightlighter 的能力升级版）。
 *
 * 旧站做法：前端 SyntaxHighlighter 3.x 扫描 `div.message pre`，把纯文本 `<pre>`
 * 改写成带行号、带配色的表格结构。缺点是要加载 XRegExp + 全部 brushes，
 * 语言识别靠 `brush: xxx` 类名，没有的情况下不出色。
 *
 * 新做法：在服务端就把 `<pre>`（含 `<pre><code>`）统一包成
 *
 *   <div class="codeblock" data-lang="php">
 *     <div class="codeblock-bar"><span class="codeblock-lang">PHP</span>
 *       <button class="codeblock-copy" data-copy>复制</button></div>
 *     <pre><code class="language-php">…</code></pre>
 *   </div>
 *
 * 配色由静态 CSS（`public/css/syntax.css`）按 `.tok-*` 类给出，语言识别在
 * 浏览器端完成（`public/js/codeblock.js` 逐行打 token），服务端不做高亮，
 * 避免大帖子拖慢渲染、也避免把不可信内容拼进 HTML 属性。
 *
 * 语言来源优先级：
 * 1. `<pre class="brush: php; ...">`（SyntaxHighlighter 旧写法，旧数据里出现过）
 * 2. `<pre><code class="language-php">` / `lang-php`
 * 3. 正文短代码 `[code]`（无语言，浏览器端做保守的通用着色）
 * 4. 均无 → `text`（只给行号与复制，不着色）
 *
 * 安全：本模块只重写属性与结构，正文文本原样保留，随后仍要过
 * `sanitizeHtmlFragment`，`data-*` 属性必须在消毒器白名单内。
 */

/** 允许的语言标识（防止把任意用户字符串带进 class） */
const KNOWN_LANGS = new Set([
  'text',
  'plain',
  'html',
  'xml',
  'css',
  'scss',
  'less',
  'js',
  'javascript',
  'ts',
  'typescript',
  'jsx',
  'tsx',
  'json',
  'yaml',
  'yml',
  'toml',
  'php',
  'python',
  'py',
  'java',
  'kotlin',
  'swift',
  'go',
  'rust',
  'rs',
  'c',
  'cpp',
  'csharp',
  'cs',
  'sql',
  'shell',
  'bash',
  'sh',
  'zsh',
  'powershell',
  'ps1',
  'dockerfile',
  'docker',
  'nginx',
  'conf',
  'ini',
  'lua',
  'ruby',
  'rb',
  'perl',
  'pl',
  'r',
  'matlab',
  'vb',
  'asm',
  'diff',
  'patch',
  'makefile',
  'markdown',
  'md',
  // 旧站编辑器/导入器产生的通用标注：内容多为命令、配置或任意文本，
  // 不是真正的 HTML 标记，按纯文本显示（见 2026-12-25 对 47 条含 <pre> 旧帖的统计）
  'markup',
  'plaintext',
  'none',
]);

/** 语言展示名（未知语言用大写原文） */
const LANG_LABELS: Record<string, string> = {
  text: '纯文本',
  plain: '纯文本',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  php: 'PHP',
  python: 'Python',
  py: 'Python',
  java: 'Java',
  kotlin: 'Kotlin',
  swift: 'Swift',
  go: 'Go',
  rust: 'Rust',
  rs: 'Rust',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  cs: 'C#',
  sql: 'SQL',
  shell: 'Shell',
  bash: 'Bash',
  sh: 'Shell',
  zsh: 'Zsh',
  powershell: 'PowerShell',
  ps1: 'PowerShell',
  dockerfile: 'Dockerfile',
  docker: 'Dockerfile',
  nginx: 'Nginx',
  conf: '配置',
  ini: 'INI',
  lua: 'Lua',
  ruby: 'Ruby',
  rb: 'Ruby',
  perl: 'Perl',
  pl: 'Perl',
  r: 'R',
  matlab: 'MATLAB',
  vb: 'VB',
  asm: '汇编',
  diff: 'Diff',
  patch: 'Patch',
  makefile: 'Makefile',
  markdown: 'Markdown',
  md: 'Markdown',
  markup: '纯文本',
  plaintext: '纯文本',
  none: '纯文本',
};

/** 语言别名归一 */
const LANG_ALIASES: Record<string, string> = {
  plain: 'text',
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  rs: 'rust',
  cs: 'csharp',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'powershell',
  docker: 'dockerfile',
  yml: 'yaml',
  rb: 'ruby',
  pl: 'perl',
  md: 'markdown',
  markup: 'text',
  plaintext: 'text',
  none: 'text',
  shtml: 'html',
  htm: 'html',
  'c++': 'cpp',
  'c#': 'csharp',
  golang: 'go',
};

export interface CodeBlockLang {
  /** 归一后的语言标识（必为 KNOWN_LANGS 成员或 'text'） */
  lang: string;
  /** 展示名 */
  label: string;
}

/** 把任意语言字符串归一为受控标识 */
export function normalizeLang(raw: string | undefined): CodeBlockLang {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '') return { lang: 'text', label: LANG_LABELS['text'] as string };
  const mapped = LANG_ALIASES[value] ?? value;
  if (!KNOWN_LANGS.has(mapped)) return { lang: 'text', label: LANG_LABELS['text'] as string };
  return { lang: mapped, label: LANG_LABELS[mapped] ?? mapped.toUpperCase() };
}

/** 从 `brush: php; gutter: false` 这类旧写法里取语言 */
function langFromBrush(cls: string): string {
  // 只取第一段 `brush: xxx`，旧语法用分号分隔多个选项
  const m = /brush\s*:\s*([a-zA-Z0-9+#._-]+)/.exec(cls);
  return m?.[1] ?? '';
}

/** 从 `language-php` / `lang-php` 取语言 */
function langFromClassList(cls: string): string {
  const m = /(?:language|lang)-([a-zA-Z0-9#+._-]+)/.exec(cls);
  return m?.[1] ?? '';
}

/** 把语言写进 `<pre>` 的属性（保留原有 class） */
function withPreClasses(preTag: string, lang: string): string {
  const original = /\bclass\s*=\s*("([^"]*)"|'([^']*)')/i.exec(preTag);
  const value = original === null ? '' : (original[2] ?? original[3] ?? '');
  // 旧编辑器留下的修饰类（brush:...、wp-block-code、notion-code、language-xxx、lang-xxx）
  // 在新外壳里没有作用，清掉以免样式冲突；其他类原样保留
  const NOISE = /^(brush:|wp-block-code$|notion-code$|language-|lang-)/i;
  const classes = new Set(value.split(/\s+/).filter((c) => c !== '' && !NOISE.test(c)));
  classes.add('code-raw');
  classes.add(`lang-${lang}`);
  const classAttr = [...classes].join(' ');
  if (original === null) {
    return preTag.replace(/^<pre\b/i, `<pre class="${classAttr}"`);
  }
  return preTag.replace(/\bclass\s*=\s*("([^"]*)"|'([^']*)')/i, `class="${classAttr}"`);
}

/**
 * 找到开标签的结束位置 `>`，跳过引号内的 `>`（AUD-029）。
 * 例：`<pre data-x="a>b">` 的结束位置是最后一个 `>`，而不是引号里的那个。
 */
function tagOpenEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let k = from; k < html.length; k += 1) {
    const c = html[k];
    if (quote !== null) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '>') return k;
  }
  return -1;
}

/** 代码块外壳（含复制按钮，复制逻辑在 `public/js/codeblock.js`） */
function wrap(preHtml: string, langInfo: CodeBlockLang): string {
  return [
    `<div class="codeblock" data-lang="${langInfo.lang}">`,
    '<div class="codeblock-bar">',
    `<span class="codeblock-lang">${langInfo.label}</span>`,
    '<button type="button" class="codeblock-copy" data-copy aria-label="复制代码">复制</button>',
    '</div>',
    preHtml,
    '</div>',
  ].join('');
}

/**
 * `<pre>` 块增强。
 *
 * 只处理最外层 `<pre ...>…</pre>`；嵌套 `<pre>` 原样保留。
 * `preHtml` 是完整的 `<pre>...</pre>` 片段。
 */
export function enhancePreBlock(preHtml: string): string {
  // 开标签（引号内的 > 不算结束）
  const openEnd = tagOpenEnd(preHtml, 0);
  if (openEnd === -1) return preHtml;
  const openTag = preHtml.slice(0, openEnd + 1);
  const body = preHtml.slice(openEnd + 1, preHtml.length - '</pre>'.length);

  const preClass = /class\s*=\s*("([^"]*)"|'([^']*)')/i.exec(openTag);
  const preClassValue = preClass === null ? '' : (preClass[2] ?? preClass[3] ?? '');

  // 语言：pre.class 里 brush/language → 子 code.class → 无
  let raw = langFromBrush(preClassValue);
  if (raw === '') raw = langFromClassList(preClassValue);

  // 子 <code>：语言可来自它的 class；同时负责补 language-xxx
  const codeOpenMatch = /^\s*<code\b/i.exec(body);
  let inner = body;
  let codeAttrs = '';
  let afterCodeOpen = body;
  if (codeOpenMatch !== null) {
    const openStart = codeOpenMatch.index;
    const openEndAt = tagOpenEnd(body, openStart);
    if (openEndAt !== -1) {
      codeAttrs = body.slice(openStart + codeOpenMatch[0].length, openEndAt);
      afterCodeOpen = body.slice(openEndAt + 1);
    }
  }

  if (raw === '' && codeAttrs !== '') {
    const codeClass = /class\s*=\s*("([^"]*)"|'([^']*)')/i.exec(codeAttrs);
    const codeClassValue = codeClass === null ? '' : (codeClass[2] ?? codeClass[3] ?? '');
    raw = langFromBrush(codeClassValue);
    if (raw === '') raw = langFromClassList(codeClassValue);
  }

  const langInfo = normalizeLang(raw);
  if (codeOpenMatch !== null && afterCodeOpen !== body) {
    const codeClass = /class\s*=\s*("([^"]*)"|'([^']*)')/i.exec(codeAttrs);
    const existing = codeClass === null ? '' : (codeClass[2] ?? codeClass[3] ?? '');
    const classes = new Set(existing.split(/\s+/).filter((c) => c !== ''));
    classes.add(`language-${langInfo.lang}`);
    const classAttr = [...classes].join(' ');
    const rest = codeClass === null ? codeAttrs : codeAttrs.replace(/\bclass\s*=\s*("([^"]*)"|'([^']*)')/i, '');
    inner = `<code${rest.trim() === '' ? '' : ` ${rest.trim()}`} class="${classAttr}">${afterCodeOpen}`;
  } else {
    inner = `<code class="language-${langInfo.lang}">${body}</code>`;
  }

  // `data-shortcode` 只作标记，不进最终输出（语言已解析完成）
  const rebuiltOpen = withPreClasses(openTag.replace(/\s+data-shortcode\s*=\s*"code"/i, ''), langInfo.lang);
  const preHtmlOut = rebuiltOpen + inner + '</pre>';
  return wrap(preHtmlOut, langInfo);
}

/**
 * `</pre` 之后必须是 `>` 或空白/`/`，否则不算结束标签。
 * 例：`</preview>` 不是 `</pre>`（AUD-030）。
 */
function isRealCloseTag(html: string, at: number): boolean {
  const next = html[at + 5];
  return next === undefined || next === '>' || next === '/' || /\s/.test(next);
}

/**
 * 在整个 HTML 片段里找出所有 `<pre>…</pre>` 并增强（配对处理，嵌套取外层）。
 *
 * 规则：
 * - 大小写不敏感（旧数据里有 `<PRE>`）；
 * - 开标签的 `>` 跳过引号内的字符；
 * - 未闭合的 `<pre>`（到文末都没有配对的 `</pre>`）视为普通文本，原样输出，
 *   然后从它后面继续扫描，不吞掉后续真正的代码块（AUD-030）。
 */
export function enhanceCodeBlocks(html: string): string {
  if (!/<pre/i.test(html)) return html;
  const lower = html.toLowerCase();
  const out: string[] = [];
  let pos = 0;

  while (pos < html.length) {
    const start = lower.indexOf('<pre', pos);
    if (start === -1) {
      out.push(html.slice(pos));
      break;
    }
    // `<preview>` / `<prefoo>` 不是 <pre>
    const afterName = html[start + 4];
    if (afterName !== undefined && /[a-z0-9_-]/i.test(afterName)) {
      out.push(html.slice(pos, start + 4));
      pos = start + 4;
      continue;
    }

    const openEnd = tagOpenEnd(html, start);
    if (openEnd === -1) {
      out.push(html.slice(pos));
      break;
    }
    // 自闭合 `<pre/>`：原样放出
    if (html[openEnd - 1] === '/') {
      out.push(html.slice(pos, openEnd + 1));
      pos = openEnd + 1;
      continue;
    }

    // 快路径：剩余文本里根本没有 `</pre`，后面所有 `<pre` 都是未闭合的，
    // 直接整段按字面输出（避免逐个向后扫描整篇导致平方级耗时，见 AUD-014）
    if (lower.indexOf('</pre', openEnd + 1) === -1) {
      out.push(html.slice(pos));
      break;
    }

    // 配对：深度计数，取外层
    let depth = 1;
    let scan = openEnd + 1;
    let closeEnd = -1;
    while (scan < html.length) {
      const nextOpen = lower.indexOf('<pre', scan);
      const nextClose = lower.indexOf('</pre', scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose && !/[a-z0-9_-]/i.test(html[nextOpen + 4] ?? '')) {
        depth += 1;
        scan = nextOpen + 4;
        continue;
      }
      if (!isRealCloseTag(html, nextClose)) {
        scan = nextClose + 5;
        continue;
      }
      depth -= 1;
      if (depth === 0) {
        const gt = html.indexOf('>', nextClose);
        closeEnd = gt === -1 ? -1 : gt + 1;
        break;
      }
      scan = nextClose + 5;
    }

    if (closeEnd === -1) {
      // 未闭合：这个 <pre 开标签按字面量输出，继续找后面的代码块
      out.push(html.slice(pos, openEnd + 1));
      pos = openEnd + 1;
      continue;
    }

    out.push(html.slice(pos, start));
    out.push(enhancePreBlock(html.slice(start, closeEnd)));
    pos = closeEnd;
  }

  return out.join('');
}
