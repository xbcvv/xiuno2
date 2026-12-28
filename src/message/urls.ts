/**
 * 消息正文 URL 归一。
 *
 * 旧站数据里的 `upload/...`、`img/...` 与 `./upload/...` 均以无前导斜杠的
 * 相对形式保存，浏览器在 /thread-xx.htm 这类深层路由下会解析成错误地址。
 * 这里统一把这两个静态目录的相对写法改成以 `/` 开头的根相对路径。
 *
 * 处理范围：只改写 HTML 标签内的 `src`、`href`、`poster` 属性值。
 * 不改动正文纯文本，避免误伤讨论路径的文字内容。
 *
 * 规则：
 * - `upload/...`       → `/upload/...`
 * - `img/...`          → `/img/...`
 * - `./upload/...`     → `/upload/...`
 * - `./img/...`        → `/img/...`
 * - `../upload/...`    → `/upload/...`（防御性，旧数据未见）
 * - 已是 `/...`、`http(s)://...`、`data:image...` 的原样保留
 */

/** 需要归一的根相对目录 */
const ROOT_RELATIVE_DIRS = ['upload', 'img'] as const;

type UrlAttribute = 'src' | 'href' | 'poster';

const URL_ATTRIBUTE_PATTERN = /\b(src|href|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi;

/** 只对 HTML 标签内部的属性做改写，不碰标签之外的文本 */
const TAG_PATTERN = /<[a-zA-Z][^>]*>/g;

/**
 * 归一单个 URL 值。
 *
 * @param value 原始 URL（可能是相对路径、绝对路径或完整 URL）
 * @returns 归一后的 URL；无需改动时原样返回
 */
export function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return value;

  const lower = trimmed.toLowerCase();

  // 绝对协议（http/https/data 等）与协议相对地址一律不动
  if (/^[a-z][a-z0-9+.-]*:/i.test(lower)) return value;
  if (lower.startsWith('//')) return value;

  // 已有根相对路径不动
  if (trimmed.startsWith('/')) return value;

  // 去掉前导的 ./ 或 ../，再判断是否命中静态目录
  const stripped = trimmed.replace(/^(?:\.{1,2}\/)+/, '');
  const normalizedLower = stripped.toLowerCase();

  for (const dir of ROOT_RELATIVE_DIRS) {
    if (normalizedLower === dir || normalizedLower.startsWith(`${dir}/`)) {
      return `/${stripped}`;
    }
  }

  return value;
}

function normalizeAttributeValue(attrValue: string): string {
  const normalized = normalizeUrl(attrValue);
  if (normalized === attrValue) return attrValue;
  return normalized;
}

function rewriteTag(tag: string): string {
  return tag.replace(URL_ATTRIBUTE_PATTERN, (match, _name: string, _quoted: string, doubleQuoted: string | undefined, singleQuoted: string | undefined) => {
    if (doubleQuoted !== undefined) {
      const next = normalizeAttributeValue(doubleQuoted);
      if (next === doubleQuoted) return match;
      return match.replace(`"${doubleQuoted}"`, `"${next}"`);
    }
    if (singleQuoted !== undefined) {
      const next = normalizeAttributeValue(singleQuoted);
      // 统一输出双引号，避免下游字符串比对与序列化歧义
      return match.replace(`'${singleQuoted}'`, `"${next}"`);
    }
    return match;
  });
}

/**
 * 对 HTML 片段中 `src`/`href`/`poster` 的相对路径做归一。
 *
 * 输入应当是消毒后的 HTML；本函数只做字符串级替换，不引入新标签。
 */
export function normalizeHtmlUrls(html: string): string {
  if (!html) return html;
  return html.replace(TAG_PATTERN, (tag) => rewriteTag(tag));
}

export type { UrlAttribute };
