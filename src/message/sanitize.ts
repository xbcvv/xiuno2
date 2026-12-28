/**
 * 消息正文 HTML 白名单消毒。
 *
 * 基于 sanitize-html 实现，标签/属性白名单对齐旧站 xn_html_safe 的放行集合：
 * - 允许标签见 ALLOWED_TAGS
 * - 允许属性见 ALLOWED_ATTRIBUTES（全局，所有标签共用）
 * - style 仅放行 ALLOWED_STYLE_PROPERTIES 中的 CSS 属性
 * - a[href] 只允许 http/https/mailto
 * - img[src] 只允许 http/https 与站内相对路径
 * - iframe[src] 只允许 http/https，且不允许 allowscriptaccess
 * - 数值型属性做范围校验
 * - javascript: / data:text/html 等危险协议一律剔除
 *
 * 设计决定（DEC-010）：旧站白名单含 <embed>/<object>（Flash 时代），实测 98 帖使用 0 次，
 * 属可移除的 XSS 面，新站不再放行；<iframe> 实测使用 4 次，保留但仅允许 http/https 且去掉 allowscriptaccess。
 *
 * 安全策略：危险标签（script/style 等）连同内容一起丢弃；其余白名单外标签
 * 丢弃标签本身但保留可见文本，避免吞正文。
 */

import sanitizeHtml from 'sanitize-html';

/** 允许的标签（对齐旧站白名单） */
export const ALLOWED_TAGS: readonly string[] = [
  'a',
  'b',
  'i',
  'u',
  's',
  'font',
  'strong',
  'em',
  'span',
  'table',
  'tr',
  'td',
  'th',
  'tbody',
  'thead',
  'tfoot',
  'caption',
  'ol',
  'ul',
  'li',
  'dl',
  'dt',
  'dd',
  'menu',
  'multicol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'p',
  'div',
  'pre',
  'br',
  'img',
  'area',
  'code',
  'blockquote',
  'iframe',
  'section',
  'fieldset',
  'legend',
  // 代码块外壳里的复制按钮（由 codeblock 模块生成；无脚本行为，仅带 data-copy 标记）
  'button',
];

/** 允许的属性（全局放行，所有标签共用） */
export const ALLOWED_ATTRIBUTES: readonly string[] = [
  'href',
  'src',
  'width',
  'height',
  'size',
  'border',
  'family',
  'class',
  'face',
  'color',
  'alt',
  'label',
  'title',
  'target',
  'type',
  'allowfullscreen',
  'wmode',
  'value',
  'cellspacing',
  'cellpadding',
  'frameborder',
  'align',
  'valign',
  'name',
  'style',
  // 代码块/复制按钮：由 shortcodes 与 codeblock 模块生成，值均受控
  'data-copy',
  'data-copy-text',
  'data-toggle',
  'id',
  'data-shortcode',
  'data-lang',
  'data-embed-tid',
];

/** style 中允许的 CSS 属性 */
export const ALLOWED_STYLE_PROPERTIES: readonly string[] = [
  'text-align',
  'color',
  'background-color',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'text-decoration',
  'width',
  'height',
  'max-width',
  'max-height',
  'min-width',
  'min-height',
  'margin-left',
  'padding-left',
  'line-height',
  'list-style-type',
  'white-space',
  'word-break',
];

/** 数值型属性的允许范围 */
const NUMERIC_ATTRIBUTE_RANGES: Record<string, { min: number; max: number }> = {
  width: { min: 0, max: 4096 },
  height: { min: 0, max: 80000 },
  size: { min: -10, max: 10 },
  border: { min: 0, max: 10 },
  cellspacing: { min: 0, max: 10 },
  cellpadding: { min: 0, max: 10 },
  frameborder: { min: 0, max: 10 },
};

/** 危险标签：连内容一起丢弃，不允许其文本落入正文 */
// AUD-006：textarea/option 这类「文本型容器」不再连内容丢弃（丢标签留文本）；
// svg/math/script/style/template 等仍整段丢弃（mXSS 面）。
const NON_TEXT_TAGS = [
  'script',
  'style',
  'xmp',
  'noscript',
  'template',
  'svg',
  'math',
  'object',
  'applet',
];

/**
 * 校验并清洗数值型属性。
 *
 * 纯数字按范围截断到 [min, max]；带单位的 CSS 值不允许出现在这些属性上。
 * 返回 null 表示该属性应被删除。
 */
function sanitizeNumericAttribute(name: string, value: string): string | null {
  const range = NUMERIC_ATTRIBUTE_RANGES[name];
  if (!range) return value;

  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;

  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return null;
  if (parsed < range.min) return String(range.min);
  if (parsed > range.max) return String(range.max);
  return trimmed;
}

/**
 * 校验 style 属性值：只允许白名单属性，且值里不能出现 url()/expression 等。
 *
 * sanitize-html 的 allowedStyles 已经按属性做了过滤；这里再兜一层，
 * 阻止 `behavior:url()`、`expression(...)`、`@import` 这类残留。
 */
const STYLE_VALUE_PATTERN = /^[^<>{};]*$/;

function buildAllowedStyles(): Record<string, RegExp[]> {
  const rule: Record<string, RegExp[]> = {};
  for (const prop of ALLOWED_STYLE_PROPERTIES) {
    rule[prop] = [STYLE_VALUE_PATTERN];
  }
  return rule;
}

/**
 * 常见危险 CSS 片段（在 allowedStyles 之外再兜一层）。
 * 一旦匹配，整个 style 属性被移除。
 */
const DANGEROUS_STYLE_PATTERN = /(expression\s*\(|url\s*\(|behavior\s*:|@import|javascript\s*:|data\s*:|<\s*script)/i;

/**
 * 对消毒前的 HTML 做一次属性级清洗：
 * - 数值属性范围校验
 * - style 危险片段移除
 *
 * 这里通过 sanitize-html 的 transformTags 实现，避免自行解析 HTML。
 */
function buildSanitizeOptions(): sanitizeHtml.IOptions {
  const allowedStyles = buildAllowedStyles();

  return {
    allowedTags: [...ALLOWED_TAGS],
    allowedAttributes: { '*': [...ALLOWED_ATTRIBUTES] },
    allowedStyles: { '*': allowedStyles },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      a: ['http', 'https', 'mailto'],
      img: ['http', 'https', 'data'],
      iframe: ['http', 'https'],
      area: ['http', 'https'],
    },
    allowedSchemesAppliedToAttributes: ['href', 'src', 'poster'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: NON_TEXT_TAGS,
    selfClosing: ['img', 'br', 'hr', 'area'],
    transformTags: {
      '*': (tagName, attribs) => {
        const next: Record<string, string> = {};
        for (const [rawName, rawValue] of Object.entries(attribs)) {
          const name = rawName.toLowerCase();
          const value = typeof rawValue === 'string' ? rawValue : '';

          // allowscriptaccess 一律丢弃（iframe 等嵌入场景）
          if (name === 'allowscriptaccess') continue;

          // AUD-004：img 的 data: 只允许位图 MIME，data:text/html 等一律剔除
          if (tagName === 'img' && name === 'src' && /^data:/i.test(value)) {
            if (!/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(value)) continue;
          }

          // 数值型属性做范围校验
          const numeric = sanitizeNumericAttribute(name, value);
          if (numeric === null) continue;

          // style：就地清洗成白名单属性，避免 allowedStyles 依据原始值
          // （含 behavior/url 等危险片段）整条丢弃，导致安全的白名单属性被连带清除。
          if (name === 'style') {
            const cleaned = sanitizeStyleValue(numeric);
            if (cleaned !== '') next[rawName] = cleaned;
            continue;
          }

          next[rawName] = numeric;
        }
        return { tagName, attribs: next };
      },
    },
  };
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** style 值清洗：只保留白名单属性并做数值范围校验 */
function sanitizeStyleValue(raw: string): string {
  const declarations = raw.split(';');
  const kept: string[] = [];
  for (const declaration of declarations) {
    const idx = declaration.indexOf(':');
    if (idx === -1) continue;
    const prop = declaration.slice(0, idx).trim().toLowerCase();
    const value = declaration.slice(idx + 1).trim();
    if (!ALLOWED_STYLE_PROPERTIES.includes(prop)) continue;
    if (value === '') continue;
    if (DANGEROUS_STYLE_PATTERN.test(value)) continue;
    if (/[<>{}]/.test(value)) continue;

    const numericProp = STYLE_NUMERIC_RANGES[prop];
    if (numericProp) {
      const parsed = /^(-?\d+(?:\.\d+)?)(px|%)?$/.exec(value);
      if (!parsed) continue;
      if (parsed[2] === '%' && numericProp.unit === 'px') continue;
      const n = Number.parseFloat(parsed[1] ?? '0');
      if (Number.isNaN(n)) continue;
      if (n < numericProp.min) continue;
      if (n > numericProp.max) continue;
    }
    kept.push(`${prop}:${value}`);
  }
  return kept.join(';');
}

/** style 中数值型属性的范围（与属性同名时共用范围定义） */
const STYLE_NUMERIC_RANGES: Record<string, { min: number; max: number; unit: 'px' | 'any' }> = {
  width: { min: 0, max: 4096, unit: 'px' },
  height: { min: 0, max: 80000, unit: 'px' },
  'max-width': { min: 0, max: 4096, unit: 'px' },
  'max-height': { min: 0, max: 80000, unit: 'px' },
  'min-width': { min: 0, max: 4096, unit: 'px' },
  'min-height': { min: 0, max: 80000, unit: 'px' },
  'margin-left': { min: -4096, max: 4096, unit: 'px' },
  'padding-left': { min: 0, max: 4096, unit: 'px' },
  'line-height': { min: 0, max: 4096, unit: 'any' },
};

const SANITIZE_OPTIONS = buildSanitizeOptions();

/**
 * 对 HTML 片段做白名单消毒。
 *
 * @param html 原始 HTML（可来自 docstring 直通、短代码展开或 UBB 转换）
 * @returns 仅包含白名单标签/属性的 HTML
 */
export function sanitizeHtmlFragment(html: string): string {
  if (!html) return '';
  try {
    // 属性级处理（数值截断 / style 清洗）已在 transformTags 对“解码后的原始属性值”完成，
    // 此处不再对 sanitize-html 已序列化的 HTML 做二次正则解析——那会把 &amp; 再转义成 &amp;amp;
    // （AUD-001），并把含 &quot; 的 style 截断。
    return sanitizeHtml(html, SANITIZE_OPTIONS);
  } catch {
    // 消毒失败时退化为纯文本，绝不输出未消毒内容
    return escapeText(html);
  }
}

/**
 * 纯文本转义（用于纯文本分支与失败兜底）。
 */
export function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export { NUMERIC_ATTRIBUTE_RANGES };
