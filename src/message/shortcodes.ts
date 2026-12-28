/**
 * 消息正文短代码展开器。
 *
 * 兼容旧站三类短代码规则（仅作为 doctype=0 的 HTML 富文本内的标记处理）：
 * - 基础短代码：b i u s size color center right blockquote url img code quote list table hr h1-h6
 * - 版面类短代码：vc_row / vc_column 系列
 * - 网盘卡片：netdisk
 * - 版面增强（旧站 till_shortcode_pack）：alert / swagbox / copy / card / tabs + tabs_pane /
 *   progress / thread（仅渲染指向本站的卡片）/ dashed_separator / vc_icon
 *
 * 代码块：`[code]` 与 `[code=php]` 输出 `<pre data-shortcode="code">`，由
 * `message/codeblock.ts` 统一补「语言标签 + 复制按钮 + 配色类」。
 *
 * 实现（2026-12-24 单遍栈式重写，修复审计 AUD-010/011/012）：
 * - 单遍扫描 + 标签栈，线性复杂度，不做「每个开标签都回头找闭合」的平方扫描；
 * - 同名嵌套按栈配对，未闭合外层不会连累内层成对标签；
 * - HTML 标签整体跳过（属性值内不展开）；`<pre>`/`<code>` 区块与短代码 `[code]` 内容按字面保留；
 * - 拼属性前统一转义；未闭合/未知标签原样保留，不吞正文、不抛异常。
 */

import { escapeText } from './sanitize.js';

/** 属性值转义（AUD-005：短代码拼属性前必须转义，不能只靠下游消毒兜底） */
function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 短代码 token（粘性匹配，从当前位置尝试）：`[name]` / `[name attr]` / `[/name]` */
const TOKEN = /\[(\/?)([a-zA-Z_][a-zA-Z0-9_]*)(?=[=\s\]])([^\]]*)\]/y;

/** 自闭合短代码（无结束标签） */
const SELF_CLOSING = new Set([
  'hr', 'dashed_separator', 'vc_separator', 'vc_empty_space', 'vc_icon',
]);

/** 无结束标签的独立卡片类短代码 */
const STANDALONE = new Set(['netdisk']);

export interface ShortcodeResult {
  html: string;
}

export interface ShortcodeOptions {
  /** 是否展开短代码；默认 true */
  enabled?: boolean;
}

/** 把属性串解析为 key → value */
function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!attrText) return attrs;
  // 正则把 `=` 留在了属性串开头，先去掉
  const trimmed = attrText.trim().replace(/^=/, '').trim();
  if (trimmed === '') return attrs;
  // `[tag key="value"]`：只有键值对，没有位置参数
  if (/^[a-zA-Z_][a-zA-Z0-9_-]*\s*=/.test(trimmed)) {
    const kvPattern = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;
    let kv: RegExpExecArray | null;
    while ((kv = kvPattern.exec(trimmed)) !== null) {
      const key = (kv[1] ?? '').toLowerCase();
      attrs[key] = kv[2] ?? kv[3] ?? kv[4] ?? '';
    }
    const firstValue = Object.values(attrs)[0];
    if (firstValue !== undefined) attrs['value'] = attrs['value'] ?? firstValue;
    return attrs;
  }
  // 无 key 的位置参数（如 `[url=https://x.com]`、`[color=#f00]`）记作 value
  const valueToken = /^("([^"]*)"|'([^']*)'|(\S+))$/.exec(trimmed);
  if (valueToken && !/^[a-zA-Z_][a-zA-Z0-9_-]*\s*=/.test(trimmed)) {
    attrs['value'] = valueToken[2] ?? valueToken[3] ?? valueToken[4] ?? '';
    return attrs;
  }
  const attrPattern = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(trimmed)) !== null) {
    const key = (match[1] ?? '').toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = value;
  }
  return attrs;
}

/** 基础标签名白名单（结束标签同样走这一集合） */
const BASIC_TAGS = new Set([
  'b', 'i', 'u', 's', 'size', 'color', 'center', 'right', 'blockquote',
  'url', 'img', 'code', 'quote', 'list', 'table', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

/** 版面类短代码白名单 */
const VC_TAGS = new Set([
  'vc_row', 'vc_column', 'vc_column_inner', 'vc_column_text',
  'vc_row_inner', 'vc_section', 'vc_empty_space', 'vc_separator',
  'dashed_separator', 'vc_icon',
]);

/** 富文本块类短代码（旧站 till_shortcode_pack） */
const BLOCK_TAGS = new Set(['alert', 'swagbox', 'card', 'tabs', 'tabs_pane']);

/** 行内短代码（无闭合；也接受成对写法） */
const INLINE_TAGS = new Set(['copy', 'progress', 'thread']);

/** 网盘卡片短代码 */
const NETDISK_TAGS = new Set(['netdisk']);

type TagKind = 'basic' | 'vc' | 'netdisk' | 'block';

function classify(tagName: string): TagKind | null {
  if (BASIC_TAGS.has(tagName)) return 'basic';
  if (VC_TAGS.has(tagName)) return 'vc';
  if (NETDISK_TAGS.has(tagName)) return 'netdisk';
  if (BLOCK_TAGS.has(tagName)) return 'block';
  return null;
}

interface Frame {
  name: string;
  kind: TagKind;
  arg: string;
  rawOpen: string;
  children: string[];
}

/** 把栈帧渲染为 HTML */
function renderFrame(frame: Frame): string {
  const inner = frame.children.join('');
  const attrs = parseAttributes(frame.arg);
  if (frame.kind === 'vc') return renderVc(frame.name, attrs, inner);
  if (frame.kind === 'block') return renderBlock(frame.name, attrs, inner);
  return renderBasic(frame.name, attrs, inner);
}

/** 当前应写入的目标（栈顶帧的 children 或根输出） */
function appendTo(root: string[], stack: Frame[], text: string): void {
  if (text === '') return;
  const top = stack[stack.length - 1];
  if (top) top.children.push(text);
  else root.push(text);
}

/**
 * 短代码展开（单遍扫描）。
 */
export function expandShortcodes(input: string, _options: ShortcodeOptions = {}): string {
  if (!input) return '';
  try {
    return expandScan(input);
  } catch {
    // 任何意外都不能中断整帖渲染
    return escapeText(input);
  }
}

/** 展开深度上限（AUD-016）：超过后该帧原样保留，避免上游消毒器的 1000 层硬限制吞掉正文 */
const MAX_FRAME_DEPTH = 64;

function expandScan(input: string): string {
  const root: string[] = [];
  const stack: Frame[] = [];
  const len = input.length;
  let i = 0;

  // AUD-014：code 区终止符搜索的失败记忆。
  // 一旦对某终止符（如 [/code]）在 pos 之后搜索失败，说明此后全文不存在该终止符，
  // 后续同类开标签直接跳过搜索（O(n²) → O(n)）。
  const noTerminatorAfter = new Map<string, number>();

  // AUD-015：预先记录每个 '<' 的标签结束位置，避免对无 '>' 的裸 '<' 做全文复制。
  const tagEndIndex = buildTagEndIndex(input);

  while (i < len) {
    const ch = input[i];

    // 1) HTML 标签：整体复制，属性值内不展开短代码
    if (ch === '<') {
      // AUD-015：只有像标签（< 后跟字母 / ! / 斜杠）才走标签分支；
      // 裸 '<'（如「a < b」）作为普通文本输出一个字符，后续内容照常解析。
      if (!LOOKS_LIKE_TAG.test(input.slice(i, i + 2))) {
        appendTo(root, stack, ch);
        i += 1;
        continue;
      }
      const end = tagEndIndex.get(i) ?? -1;
      if (end === -1) {
        appendTo(root, stack, ch);
        i += 1;
        continue;
      }
      const tag = input.slice(i, end + 1);
      const openMatch = /^<(pre|code)\b[^>]*>/i.exec(tag);
      if (openMatch) {
        // 代码区块：整体复制，内部短代码字面保留
        const name = openMatch[1] ?? 'code';
        const found = findCodeTerminator(input, end + 1, name, noTerminatorAfter);
        if (found !== null) {
          // AUD-017：body 不含终止符原文，再拼转换后的终止符（[/code] → </code>）
          const body = input.slice(i, found.stop - found.terminatorRaw.length);
          appendTo(root, stack, body + found.terminator);
          i = found.stop;
          continue;
        }
      }
      appendTo(root, stack, tag);
      i = end + 1;
      continue;
    }

    // 2) 短代码 token
    if (ch === '[') {
      TOKEN.lastIndex = i;
      const match = TOKEN.exec(input);
      if (match) {
        const raw = match[0];
        const isClosing = match[1] === '/';
        const name = (match[2] ?? '').toLowerCase();
        const arg = match[3] ?? '';
        const kind = classify(name);

        // 未知标签：行内短代码（copy/progress/thread）先尝试，再考虑保留原文
        if (!kind) {
          if (!isClosing && INLINE_TAGS.has(name)) {
            // 允许 `[tag=值]` 与 `[tag]内容[/tag]` 两种写法
            const found = findCodeTerminator(input, i + raw.length, name, noTerminatorAfter, true);
            const attrValue = parseAttributes(arg)['value'];
            if (found !== null) {
              const content = input.slice(i + raw.length, found.stop - found.terminatorRaw.length);
              appendTo(root, stack, renderInline(name, attrValue, content));
              i = found.stop;
              continue;
            }
            appendTo(root, stack, renderInline(name, attrValue, ''));
            i += raw.length;
            continue;
          }
          appendTo(root, stack, raw);
          i += raw.length;
          continue;
        }

        if (isClosing) {
          let idx = -1;
          for (let k = stack.length - 1; k >= 0; k -= 1) {
            if (stack[k]?.name === name) {
              idx = k;
              break;
            }
          }
          if (idx === -1) {
            appendTo(root, stack, raw);
            i += raw.length;
            continue;
          }
          // 自动闭合内层未闭合帧
          while (stack.length - 1 > idx) {
            const inner = stack.pop() as Frame;
            appendTo(root, stack, renderFrame(inner));
          }
          const frame = stack.pop() as Frame;
          appendTo(root, stack, renderFrame(frame));
          i += raw.length;
          continue;
        }

        // 独立卡片（netdisk）
        if (kind === 'netdisk' || STANDALONE.has(name)) {
          appendTo(root, stack, renderNetdiskCard(parseAttributes(arg)));
          i += raw.length;
          continue;
        }

        // 自闭合（无结束标签；可能有属性，如 [vc_icon icon="fa fa-star"]）
        if (SELF_CLOSING.has(name)) {
          appendTo(root, stack, renderEmpty(name, parseAttributes(arg)));
          i += raw.length;
          continue;
        }

        // 短代码 [code] / [code=php]：内容按字面展示，不展开内部标记
        if (name === 'code') {
          const found = findCodeTerminator(input, i + raw.length, 'code', noTerminatorAfter, true);
          if (found === null) {
            appendTo(root, stack, raw);
            i += raw.length;
            continue;
          }
          const content = input.slice(i + raw.length, found.stop - found.terminatorRaw.length);
          appendTo(root, stack, codeBlockHtml(content, parseAttributes(arg)['value']));
          i = found.stop;
          continue;
        }

        // 行内短代码（无闭合）：[copy=xxx] [progress=60] [thread=12]
        if (INLINE_TAGS.has(name)) {
          // 允许 `[copy]xxx[/copy]` 与 `[copy=xxx]` 两种写法
          const found = findCodeTerminator(input, i + raw.length, name, noTerminatorAfter, true);
          const attrValue = parseAttributes(arg)['value'];
          if (found !== null) {
            const content = input.slice(i + raw.length, found.stop - found.terminatorRaw.length);
            appendTo(root, stack, renderInline(name, attrValue, content));
            i = found.stop;
            continue;
          }
          appendTo(root, stack, renderInline(name, attrValue, ''));
          i += raw.length;
          continue;
        }

        // 其他成对标签：入栈（AUD-016：超过深度上限则原样保留，不展开）
        if (stack.length >= MAX_FRAME_DEPTH) {
          appendTo(root, stack, raw);
          i += raw.length;
          continue;
        }
        stack.push({ name, kind, arg, rawOpen: raw, children: [] });
        i += raw.length;
        continue;
      }
      // `[` 但不是已知形态：原样输出一个字符
      appendTo(root, stack, ch);
      i += 1;
      continue;
    }

    // 3) 普通文本：复制到下一个 `<` 或 `[`
    let next = i + 1;
    while (next < len && input[next] !== '<' && input[next] !== '[') next += 1;
    appendTo(root, stack, input.slice(i, next));
    i = next;
  }

  // 未闭合帧：保留开标签原文（不吞正文，也不假装闭合）
  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    appendTo(root, stack, frame.rawOpen + frame.children.join(''));
  }

  return root.join('');
}

/** 判断 `<` 后是否像标签开头（AUD-015）：字母、`!`、斜杠 */
const LOOKS_LIKE_TAG = /^<[a-zA-Z/!]/;

/**
 * 预扫描：为每个 `<` 记录其标签结束位置（`>` 的下标）。
 * 一次线性扫描，替代每次遇到 `<` 都 `indexOf('>')` 的全量搜索。
 */
function buildTagEndIndex(input: string): Map<number, number> {
  const index = new Map<number, number>();
  let i = input.indexOf('<');
  while (i !== -1 && i < input.length) {
    const end = input.indexOf('>', i + 1);
    if (end === -1) break; // 之后没有 `>`，余下的 `<` 都不是标签
    index.set(i, end); // 存 `>` 的下标
    i = input.indexOf('<', end + 1);
  }
  return index;
}

interface CodeTerminator {
  /** 终止符结束位置（不含） */
  stop: number;
  /** 转换后的终止符（短代码 `[/code]` 已转成 `</code>`） */
  terminator: string;
  /** 输入中的终止符原文（长度用于切 body） */
  terminatorRaw: string;
}

/**
 * 搜索代码区终止符（AUD-014）。
 * 终止符同时接受 HTML `</name>` 与短代码 `[/name]` 两种写法；
 * 搜索失败时记住「pos 之后不存在该终止符」，使同族未闭合开标签变成 O(1)。
 */
function findCodeTerminator(
  input: string,
  from: number,
  name: string,
  memo: Map<string, number>,
  shortcodeOnly = false,
): CodeTerminator | null {
  const key = shortcodeOnly ? `[/${name}]` : name;
  const failedAt = memo.get(key);
  if (failedAt !== undefined && from >= failedAt) return null;

  // AUD-019：合并为单一正则，首命中即停（不再两个模式各自扫完剩余全文）
  const pattern = shortcodeOnly
    ? new RegExp(`\\[\\/${name}\\]`, 'i')
    : new RegExp(`(</${name}\\s*>|\\[\\/${name}\\])`, 'i');

  const m = pattern.exec(input.slice(from));
  if (m === null) {
    memo.set(key, from);
    return null;
  }

  const stop = from + m.index + m[0].length;
  const rawTerminator = m[0];
  // 短代码形式终止符转成 HTML 结束标签，避免残留字面
  const terminator = rawTerminator.startsWith('[/') ? `</${name}>` : rawTerminator;
  return { stop, terminator, terminatorRaw: rawTerminator };
}

/** 基础短代码 → HTML */
function renderBasic(name: string, attrs: Record<string, string>, inner: string): string {
  switch (name) {
    case 'b':
    case 'i':
    case 'u':
    case 's':
      return `<${name}>${inner}</${name}>`;
    case 'center':
      return `<div style="text-align:center">${inner}</div>`;
    case 'right':
      return `<div style="text-align:right">${inner}</div>`;
    case 'blockquote':
    case 'quote':
      return `<blockquote>${inner}</blockquote>`;
    case 'code':
      return codeBlockHtml(inner, attrs['value'] ?? attrs['lang']);
    case 'size': {
      const raw = attrs['value'] ?? attrs['size'] ?? '';
      const size = clampFontSize(raw);
      return size === null ? `<span>${inner}</span>` : `<span style="font-size:${size}px">${inner}</span>`;
    }
    case 'color': {
      const color = sanitizeColor(attrs['value'] ?? attrs['color'] ?? '');
      return color === null ? `<span>${inner}</span>` : `<span style="color:${color}">${inner}</span>`;
    }
    case 'url': {
      const href = sanitizeHref(attrs['value'] ?? attrs['url'] ?? attrs['href'] ?? inner.trim());
      if (href === null) return `<span>${inner}</span>`;
      return `<a href="${escapeAttr(href)}">${inner}</a>`;
    }
    case 'img': {
      const src = sanitizeImageSrc(attrs['value'] ?? attrs['src'] ?? attrs['url'] ?? inner.trim());
      if (src === null) return `<span>${inner}</span>`;
      return `<img src="${escapeAttr(src)}" />`;
    }
    case 'list': {
      if (!inner.includes('[*]')) return `<ul>${inner}</ul>`;
      const items = inner.split('[*]').map((s) => s.trim()).filter((s) => s !== '');
      return `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
    }
    case 'table':
      return `<table>${inner}</table>`;
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return `<${name}>${inner}</${name}>`;
    default:
      return inner;
  }
}

/** 语言标识白名单（与 message/codeblock.ts 的 KNOWN_LANGS 保持同步的宽松版） */
function safeLang(raw: string | undefined): string {
  const value = (raw ?? '').trim().toLowerCase().replace(/^["']|["']$/g, '');
  return /^[a-z0-9+#._-]{1,24}$/.test(value) ? value : '';
}

/** 代码块：由 codeblock.ts 统一加外壳，这里只给语言标记 */
function codeBlockHtml(content: string, lang: string | undefined): string {
  const safe = safeLang(lang);
  const classAttr = safe === '' ? '' : ` class="language-${safe}"`;
  const langAttr = safe === '' ? '' : ` data-shortcode="code"`;
  return `<pre${langAttr}><code${classAttr}>${content}</code></pre>`;
}

/** 校验 style 里的颜色类名（swagbox / alert 允许的枚举） */
const ALERT_STYLES = new Set(['primary', 'secondary', 'info', 'success', 'danger', 'warning']);
const SWAG_STYLES = new Set([
  'purple', 'red', 'dreamy', 'cosmos', 'olive', 'sun', 'lavender', 'deepdark',
]);

/** 自闭合短代码渲染（hr / 分隔线 / 留白 / 图标） */
function renderEmpty(name: string, attrs: Record<string, string>): string {
  switch (name) {
    case 'hr':
      return '<hr />';
    case 'dashed_separator':
    case 'vc_separator':
      return '<hr class="vc-separator" />';
    case 'vc_empty_space': {
      const raw = (attrs['height'] ?? attrs['value'] ?? '20px').trim();
      const height = /^\d{1,4}(px|rem|em|%)$/.test(raw) ? raw : '20px';
      return `<div class="vc-empty-space" style="height:${height}"></div>`;
    }
    case 'vc_icon': {
      const raw = attrs['icon'] ?? attrs['icon_fontawesome'] ?? attrs['value'] ?? '';
      const classes = raw
        .split(/\s+/)
        .filter((c) => /^(icon|fa|fa[srb]?)-[a-zA-Z0-9-]+$/.test(c) || c === 'fa' || c === 'fas' || c === 'far')
        .slice(0, 6)
        .join(' ');
      return classes === '' ? '' : `<i class="${escapeAttr(classes)}"></i>`;
    }
    default:
      return '';
  }
}

/** 富文本块短代码（旧站 till_shortcode_pack 的 alert / swagbox / card / tabs） */
function renderBlock(name: string, attrs: Record<string, string>, inner: string): string {
  switch (name) {
    case 'alert': {
      const style = (attrs['style'] ?? attrs['value'] ?? 'info').trim().toLowerCase();
      const cls = ALERT_STYLES.has(style) ? style : 'info';
      return `<section class="alert alert-${cls}">${inner}</section>`;
    }
    case 'swagbox': {
      const style = (attrs['style'] ?? attrs['value'] ?? 'purple').trim().toLowerCase();
      const cls = SWAG_STYLES.has(style) ? style : 'purple';
      return `<section class="fancy-bg-container fancy-bg-${cls}">${trimBr(inner)}</section>`;
    }
    case 'card': {
      const title = attrs['value'] ?? attrs['title'] ?? '';
      if (title === '') return `<section class="card card-body">${inner}</section>`;
      return `<section class="card"><div class="card-header">${escapeText(title)}</div><div class="card-body">${inner}</div></section>`;
    }
    case 'tabs':
      return renderTabs(inner);
    case 'tabs_pane': {
      // 先输出内部标记，[tabs] 闭合时按标记切分（见 renderTabs）。
      // 不用正则反解 HTML：面板里允许任意 HTML（含嵌套 section/div），正则会截断内容（AUD-028）。
      const label = attrs['label'] ?? attrs['value'] ?? '';
      return PANE_OPEN + encodeURIComponent(label) + PANE_MID + inner + PANE_CLOSE;
    }
    default:
      return inner;
  }
}

/** 解开短代码正文里的常见 HTML 实体（只处理确定的安全子集） */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

/** 去掉首尾的 `<br />` / `<br>` / 换行（旧站 swagbox 用 `trim($x, "<br>")`） */
function trimBr(html: string): string {
  return html
    .replace(/^(?:\s|<br\s*\/?>)+/i, '')
    .replace(/(?:\s|<br\s*\/?>)+$/i, '');
}

/** tabs_pane 的内部标记（只在渲染过程中短暂存在，不会进入最终 HTML） */
const PANE_OPEN = '\u0001x2pane\u0001';
const PANE_MID = '\u0001';
const PANE_CLOSE = '\u0001x2pane-end\u0001';

/** tabs 唯一 id 计数（同一帖子内多组 tabs 不冲突） */
let tabsSeq = 1;

/**
 * 标签页：把 `[tabs_pane]` 的内部标记切成 Bootstrap 4 的 nav-tabs。
 * 面板内容原样保留（不再用正则解析 HTML），未闭合的最后一个面板取到文末。
 */
function renderTabs(inner: string): string {
  const panes: Array<{ label: string; html: string }> = [];
  let cursor = 0;
  for (;;) {
    const openAt = inner.indexOf(PANE_OPEN, cursor);
    if (openAt === -1) break;
    const midAt = inner.indexOf(PANE_MID, openAt + PANE_OPEN.length);
    const closeAt = inner.indexOf(PANE_CLOSE, midAt === -1 ? openAt : midAt + PANE_MID.length);
    if (midAt === -1) break;
    const labelRaw = inner.slice(openAt + PANE_OPEN.length, midAt);
    let label = labelRaw;
    try { label = decodeURIComponent(labelRaw); } catch { label = labelRaw; }
    const bodyStart = midAt + PANE_MID.length;
    const bodyEnd = closeAt === -1 ? inner.length : closeAt;
    panes.push({ label, html: inner.slice(bodyStart, bodyEnd) });
    if (closeAt === -1) break;
    cursor = closeAt + PANE_CLOSE.length;
  }

  if (panes.length === 0) {
    return `<div class="tab-content card"><div class="card-body">${inner}</div></div>`;
  }

  const idBase = `till_tab_${tabsSeq++}`;
  const navItems = panes
    .map((pane, idx) => {
      const active = idx === 0 ? ' active' : '';
      const label = pane.label === '' ? `标签 ${idx + 1}` : escapeText(pane.label);
      return (
        `<li class="nav-item"><a class="nav-link${active}" data-toggle="tab" href="#${idBase}_${idx}" role="tab">` +
        `${label}</a></li>`
      );
    })
    .join('');
  const paneHtml = panes
    .map((pane, idx) => {
      const active = idx === 0 ? ' active show' : '';
      return `<div class="tab-pane fade${active}" id="${idBase}_${idx}" role="tabpanel">${pane.html}</div>`;
    })
    .join('');
  return (
    `<div class="nav-align-top"><ul class="nav nav-tabs" role="tablist">${navItems}</ul>` +
    `<div class="tab-content card"><div class="card-body">${paneHtml}</div></div></div>`
  );
}

/** 行内短代码：copy / progress / thread */
function renderInline(name: string, attrValue: string | undefined, content: string): string {
  switch (name) {
    case 'copy': {
      // 与旧站一致：`[copy=要复制的文字]显示文字[/copy]` 的复制内容取等号后的值。
      // 只有正文时按纯文本处理（解实体），不用 `<[^>]+>` 删标签——那会把
      // `a<b then c>d` 里的 `<b then c>` 当标签吞掉（AUD-031）。
      const text = attrValue !== undefined && attrValue !== ''
        ? attrValue
        : decodeEntities(content);
      if (text === '') return '<span class="btn btn-sm btn-link">点击复制</span>';
      const label = text.length > 24 ? `${text.slice(0, 24)}…` : text;
      return (
        `<button type="button" class="btn btn-sm btn-outline-secondary btn-copy" data-copy` +
        ` data-copy-text="${escapeAttr(text)}" title="点击复制：${escapeAttr(label)}">` +
        `<i class="icon-clone"></i> 点击复制</button>`
      );
    }
    case 'progress': {
      const raw = Number.parseInt((attrValue ?? '0').trim(), 10);
      const value = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
      return (
        `<div class="progress"><div class="progress-bar" role="progressbar" style="width:${value}%"` +
        ` aria-valuenow="${value}" aria-valuemin="0" aria-valuemax="100">${value}%</div></div>`
      );
    }
    case 'thread': {
      // 只渲染指向本站的帖子卡片；不查库（短代码层无数据库），由前端脚本补充交互
      const tid = (attrValue ?? '').replace(/[^0-9]/g, '');
      const showText = content !== '' ? content : '阅读全文';
      if (tid === '') return content; // 没有合法 tid：不丢用户写的内容（AUD-032）
      return (
        `<div class="embed-card" data-embed-tid="${tid}">` +
        `<div class="embed-card-info"><a class="card-name" href="/t/${tid}">帖子 #${tid}</a>` +
        `<div class="card-controls"><a class="card-btn-deep" href="/t/${tid}">${escapeText(showText)}</a></div>` +
        `</div></div>`
      );
    }
    default:
      return content;
  }
}

/** 版面类短代码 → HTML（样式走白名单） */
function renderVc(name: string, attrs: Record<string, string>, inner: string): string {
  switch (name) {
    case 'vc_row':
    case 'vc_row_inner':
    case 'vc_section':
      return `<div class="vc-row">${inner}</div>`;
    case 'vc_column':
    case 'vc_column_inner': {
      const width = sanitizeColumnWidth(attrs['width'] ?? '');
      if (width === null) return `<div class="vc-column">${inner}</div>`;
      return `<div class="vc-column" style="width:${width}">${inner}</div>`;
    }
    case 'vc_column_text':
      return `<div class="vc-column-text">${inner}</div>`;
    case 'vc_empty_space':
      return `<div class="vc-empty-space"></div>`;
    case 'vc_separator':
    case 'dashed_separator':
      return '<hr class="vc-separator" />';
    case 'vc_icon':
      return renderEmpty('vc_icon', attrs);
    default:
      return inner;
  }
}

/** 网盘卡片：把属性拼成一张带链接的卡片 */
function renderNetdiskCard(attrs: Record<string, string>): string {
  const title = escapeText(attrs['title'] ?? attrs['name'] ?? '网盘资源');
  const url = sanitizeHref(attrs['url'] ?? attrs['href'] ?? '');
  const code = attrs['code'] ?? attrs['pwd'] ?? attrs['password'] ?? '';

  const parts: string[] = [];
  parts.push('<div class="netdisk-card">');
  parts.push(`<span class="netdisk-title">${title}</span>`);
  if (url !== null) {
    parts.push(` <a href="${escapeAttr(url)}">下载</a>`);
  }
  if (code) {
    parts.push(` <span class="netdisk-code">提取码：${escapeText(code)}</span>`);
  }
  parts.push('</div>');
  return parts.join('');
}

/** 只接受数字字号并限制 1..72 */
function clampFontSize(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  if (Number.isNaN(n) || n < 1 || n > 72) return null;
  return n;
}

/** 颜色：hex 或常见颜色名 */
function sanitizeColor(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z]{3,20}$/.test(trimmed)) return trimmed;
  return null;
}

/** 列宽：1/2、1/3、1/4 这类分数或 33.33% */
function sanitizeColumnWidth(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{1,2}(\.\d{1,2})?%$/.test(trimmed)) return trimmed;
  if (/^\d{1,2}\/\d{1,2}$/.test(trimmed)) {
    const [numStr, denStr] = trimmed.split('/');
    if (!numStr || !denStr) return null;
    const num = Number.parseInt(numStr, 10);
    const den = Number.parseInt(denStr, 10);
    if (den <= 0 || num < 0 || num > den) return null;
    const pct = Math.round((num / den) * 10000) / 100;
    return `${pct}%`;
  }
  return null;
}

/** 拒绝协议相对与反斜杠变体（AUD-013） */
function isProtocolRelative(value: string): boolean {
  return /^(\/\/|\\|\/\\|\\\\|\/\\)/.test(value);
}

/** 链接：仅 http/https/mailto 与站内相对路径 */
function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (/^\s*(javascript|data|vbscript)\s*:/i.test(trimmed)) return null;
  if (isProtocolRelative(trimmed)) return null;
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  if (/^\/[^\s]*$/.test(trimmed)) return trimmed;
  if (/^\.{0,2}\/?(upload|img)\//i.test(trimmed)) return trimmed;
  return null;
}

/** 图片：仅 http/https、站内相对路径与 data:image */
function sanitizeImageSrc(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (/^\s*(javascript|vbscript)\s*:/i.test(trimmed)) return null;
  if (isProtocolRelative(trimmed)) return null;
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (/^https?:/i.test(trimmed)) return trimmed;
  if (/^\/[^\s]*$/.test(trimmed)) return trimmed;
  if (/^\.{0,2}\/?(upload|img)\//i.test(trimmed)) return trimmed;
  return null;
}
