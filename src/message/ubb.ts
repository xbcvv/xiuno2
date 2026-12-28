/**
 * UBB → HTML（仅 doctype=3 的兼容路径）。
 *
 * 设计（2026-12-24 重写，修复审计 AUD-002 / AUD-003 / AUD-008）：
 * - 单遍栈式扫描，线性复杂度：每个 token 只处理一次，未闭合标签不再重复扫描剩余文本；
 * - 同名嵌套按栈配对（`[b][b]x[/b][/b]` → `<b><b>x</b></b>`），不再惰性正则错配；
 * - 先整体 `escapeText`，再拼标签：属性值不再二次转义（否则 `&` 会变成 `&amp;amp;`）；
 * - `[code]` 内容按字面展示，内部不再解析 UBB 标记；
 * - 未知标签 / 未闭合标签：保留转义后的原文，不吞正文、不抛异常。
 */

import { escapeText, sanitizeHtmlFragment } from './sanitize.js';

/** 支持成对出现的标签（小写） */
const PAIRED = new Set([
  'b', 'i', 'u', 's', 'center', 'right', 'quote', 'blockquote', 'url', 'img',
  'color', 'size', 'list', 'table', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

/** 自闭合标签 */
const SELF_CLOSING = new Set(['hr']);

/** 展开深度上限（AUD-016）：超过后该标签原样保留，避免上游消毒器 1000 层硬限制吞掉正文 */
const MAX_UBB_DEPTH = 64;

/** 颜色值限制在安全字符集内 */
function safeColor(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z]{3,20}$/.test(trimmed)) return trimmed;
  return null;
}

/** 字号：1..7 或像素 8..72 */
function safeSize(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^[1-7]$/.test(trimmed)) return `${Number.parseInt(trimmed, 10) * 2 + 10}px`;
  if (/^\d{1,2}$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10);
    if (n >= 8 && n <= 72) return `${n}px`;
  }
  return null;
}

/** URL：只允许 http/https/mailto 与站内相对路径 */
function safeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (/^\s*(javascript|data|vbscript)\s*:/i.test(trimmed)) return null;
  // AUD-013：协议相对与反斜杠变体（浏览器会把 /\ 解析为 //）
  if (/^(\/\/|\\|\/\\)/.test(trimmed)) return null;
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed;
  if (/^\/[^\s]*$/.test(trimmed)) return trimmed;
  if (/^\.{0,2}\/?(upload|img)\//i.test(trimmed)) return `/${trimmed.replace(/^\.{1,2}\//, '')}`;
  return null;
}

/** 二维表转成 HTML 表格（内容已转义） */
function renderTable(content: string): string {
  const rows = content.split(/\r?\n/).map((line) => line.trim());
  const cells: string[][] = [];
  let caption = '';
  for (const row of rows) {
    if (row === '') continue;
    if (/^\|\|.*\|\|$/.test(row)) {
      caption = row.slice(2, -2).trim();
      continue;
    }
    const cols = row.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    cells.push(cols);
  }
  if (cells.length === 0) return content;

  const [header, ...body] = cells;
  const parts: string[] = ['<table>'];
  if (caption) parts.push(`<caption>${caption}</caption>`);
  if (header) {
    parts.push('<thead><tr>');
    for (const cell of header) parts.push(`<th>${cell}</th>`);
    parts.push('</tr></thead>');
  }
  if (body.length > 0) {
    parts.push('<tbody>');
    for (const row of body) {
      parts.push('<tr>');
      for (const cell of row) parts.push(`<td>${cell}</td>`);
      parts.push('</tr>');
    }
    parts.push('</tbody>');
  }
  parts.push('</table>');
  return parts.join('');
}

/** 列表：把 `[*]` 拆成 <li> */
function renderList(content: string, ordered: boolean): string {
  const items = content
    .split(/\[\*\]/g)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  const tag = ordered ? 'ol' : 'ul';
  const inner = items.map((item) => `<li>${item}</li>`).join('');
  return `<${tag}>${inner}</${tag}>`;
}

interface Frame {
  name: string;
  arg: string;
  rawOpen: string;
  children: string[];
}

/** 把栈帧渲染为 HTML */
function renderFrame(frame: Frame): string {
  const inner = frame.children.join('');
  const { name, arg } = frame;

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
    case 'quote':
    case 'blockquote':
      return `<blockquote>${inner}</blockquote>`;
    case 'code':
      return `<pre><code>${inner}</code></pre>`;
    case 'color': {
      const safe = safeColor(arg);
      return safe === null ? inner : `<span style="color:${safe}">${inner}</span>`;
    }
    case 'size': {
      const safe = safeSize(arg);
      return safe === null ? inner : `<span style="font-size:${safe}">${inner}</span>`;
    }
    case 'url': {
      // [url=xxx]...[/url] 用 arg；[url]xxx[/url] 用 inner 本身
      const target = arg.trim() === '' ? inner.trim() : arg;
      const safe = safeUrl(target);
      if (safe === null) return inner;
      return `<a href="${safe}">${inner}</a>`;
    }
    case 'img': {
      const safe = safeUrl(arg || inner);
      if (safe === null) return inner;
      return `<img src="${safe}" />`;
    }
    case 'list': {
      const ordered = /^1$/.test(arg.trim());
      return renderList(inner, ordered);
    }
    case 'table':
      return renderTable(inner);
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

/** 当前应写入的目标（栈顶帧的 children 或根输出） */
function appendTo(root: string[], stack: Frame[], text: string): void {
  if (text === '') return;
  const top = stack[stack.length - 1];
  if (top) top.children.push(text);
  else root.push(text);
}

/**
 * 单遍栈式解析（输入已整体转义）。
 */
function parseUbb(text: string): string {
  const root: string[] = [];
  const stack: Frame[] = [];
  // 匹配 [name] / [/name] / [name=arg]（arg 可含 `://`，不含 `]`）
  const TOKEN = /\[(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:=([^\]]*))?\]/g;
  let pos = 0;
  let match: RegExpExecArray | null;

  // AUD-018：UBB 层 [code] 终止符搜索失败记忆（失败起点之后不再重复全扫）
  let codeCloseFailedFrom = -1;

  while ((match = TOKEN.exec(text)) !== null) {
    const literal = text.slice(pos, match.index);
    pos = match.index + match[0].length;

    const isClosing = match[1] === '/';
    const name = (match[2] ?? '').toLowerCase();
    const arg = match[3] ?? '';
    const raw = match[0];

    if (!PAIRED.has(name) && !SELF_CLOSING.has(name)) {
      // 未知标签：原样保留
      appendTo(root, stack, literal + raw);
      continue;
    }

    // 先把标签前的字面文本写入当前帧
    appendTo(root, stack, literal);

    if (isClosing) {
      // 找最近的同名开标签
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]?.name === name) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        // 没有匹配的开标签：原样保留
        appendTo(root, stack, raw);
        continue;
      }
      // 先自动闭合内层未闭合的帧（按出栈顺序渲染回父帧）
      while (stack.length - 1 > idx) {
        const inner = stack.pop() as Frame;
        appendTo(root, stack, renderFrame(inner));
      }
      const frame = stack.pop() as Frame;
      appendTo(root, stack, renderFrame(frame));
      continue;
    }

    // 自闭合
    if (SELF_CLOSING.has(name)) {
      appendTo(root, stack, '<hr />');
      continue;
    }

    // [code]：内容按字面展示，不解析内部标记
    if (name === 'code') {
      if (codeCloseFailedFrom !== -1 && pos >= codeCloseFailedFrom) {
        appendTo(root, stack, raw);
        continue;
      }
      const closePattern = /\[\/code\]/gi;
      closePattern.lastIndex = pos;
      const close = closePattern.exec(text);
      if (!close) {
        codeCloseFailedFrom = pos;
        // 未闭合：保留开标签原文
        appendTo(root, stack, raw);
        continue;
      }
      const content = text.slice(pos, close.index);
      appendTo(root, stack, `<pre><code>${content}</code></pre>`);
      pos = close.index + close[0].length;
      TOKEN.lastIndex = pos;
      continue;
    }

    // 其他成对标签：入栈（AUD-016：超过深度上限则原样保留，不展开）
    if (stack.length >= MAX_UBB_DEPTH) {
      appendTo(root, stack, raw);
      continue;
    }
    stack.push({ name, arg, rawOpen: raw, children: [] });
  }

  // 尾部字面文本
  appendTo(root, stack, text.slice(pos));

  // 未闭合的帧：保留开标签原文（不吞正文，也不假装闭合）
  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    appendTo(root, stack, frame.rawOpen + frame.children.join(''));
  }

  return root.join('');
}

/**
 * 把 UBB 文本转换为 HTML。
 *
 * @param input 原始 UBB 文本（未转义）
 * @returns 消毒后的 HTML
 */
export function ubbToHtml(input: string): string {
  if (!input) return '';
  try {
    // 第一步：整体转义，确保原文中的 < > & 不会以标签形态进入后续步骤
    const escaped = escapeText(input);
    // 第二步：单遍栈式解析
    const html = parseUbb(escaped);
    // 第三步：消毒兜底
    return sanitizeHtmlFragment(html);
  } catch {
    // 异常时退化为纯文本，绝不输出未消毒内容
    return escapeText(input);
  }
}
