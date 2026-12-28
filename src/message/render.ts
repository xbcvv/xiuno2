/**
 * 消息渲染统一入口。
 *
 * 渲染顺序固定（铁律 4）：
 *   按 doctype 转文本 → 短代码展开 → 代码块增强 → HTML 白名单消毒 → 相对路径归一
 *
 * doctype：
 * - 0 = HTML 富文本（旧站 98 帖全部为 0）
 * - 1 = 纯文本（转义后把换行转成 <br />）
 * - 2 = 纯文本（markdown 留到二期，当前与 1 相同处理）
 * - 3 = UBB（兼容路径）
 *
 * 所有分支最终都走「短代码 → 消毒 → 路径归一」，任何一步都不输出未消毒内容。
 */

import { enhanceCodeBlocks } from './codeblock.js';
import { escapeText, sanitizeHtmlFragment } from './sanitize.js';
import { expandShortcodes } from './shortcodes.js';
import { ubbToHtml } from './ubb.js';
import { normalizeHtmlUrls } from './urls.js';

export interface RenderMessageInput {
  /** 帖子正文原文 */
  message: string;
  /** 正文格式：0 HTML / 1 纯文本 / 2 纯文本 / 3 UBB */
  doctype: number;
}

/** 纯文本分支：转义 + 换行转 <br /> */
function renderPlainText(message: string): string {
  const escaped = escapeText(message);
  return escaped.replace(/\r\n|\r|\n/g, '<br />');
}

/**
 * 渲染消息正文为可安全输出的 HTML。
 */
export function renderMessage(input: RenderMessageInput): string {
  const message = typeof input.message === 'string' ? input.message : '';
  const doctype = Number.isFinite(input.doctype) ? input.doctype : 0;

  // 1) 按 doctype 转文本
  let html: string;
  switch (doctype) {
    case 1:
    case 2:
      html = renderPlainText(message);
      break;
    case 3:
      html = ubbToHtml(message);
      break;
    case 0:
    default:
      html = message;
      break;
  }

  // 2) 短代码展开（纯文本分支不展开：纯文本里的 [b] 应作为文字保留）
  if (doctype === 0 || doctype === 3) {
    html = expandShortcodes(html);
  }

  // 3) 代码块增强：<pre> 统一包成「语言标签 + 复制按钮 + 配色类」外壳
  //    （旧站 xn_syntax_hightlighter 的功能升级；文本内容不做任何改写）
  html = enhanceCodeBlocks(html);

  // 4) HTML 白名单消毒
  html = sanitizeHtmlFragment(html);

  // 5) 相对路径归一
  html = normalizeHtmlUrls(html);

  return html;
}

export { sanitizeHtmlFragment, escapeText, expandShortcodes, ubbToHtml, normalizeHtmlUrls, enhanceCodeBlocks };
