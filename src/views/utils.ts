/**
 * 视图公共工具：时间格式化、URL 构造、分页、原始 HTML 注入。
 *
 * `raw()` 是本项目唯一允许把字符串当 HTML 注入 JSX 的入口，
 * 调用点必须遵守铁律 5：内容只能来自 `renderMessage` 输出或本模块自产的静态片段。
 */

import { raw as honoRaw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';

/**
 * 把已确认安全的 HTML 片段标记为「无需转义」。
 *
 * 只允许两类来源：
 * 1. `renderMessage()` 的返回值（消息体）；
 * 2. 本模块生成的结构性片段。
 */
export function safeHtml(html: string): HtmlEscapedString {
  return honoRaw(html);
}

const pad2 = (value: number): string => (value < 10 ? `0${value}` : String(value));

/** 把 Unix 秒格式化为 `YYYY-MM-DD`（本地时区取决于运行环境，这里固定按 UTC+8 展示） */
export function formatDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—';
  const date = new Date(unixSeconds * 1000 + 8 * 3600 * 1000);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 把 Unix 秒格式化为 `YYYY-MM-DD HH:mm` */
export function formatDateTime(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—';
  const date = new Date(unixSeconds * 1000 + 8 * 3600 * 1000);
  return `${formatDate(unixSeconds)} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`;
}

/** 版块链接 */
export function forumUrl(fid: number): string {
  return `/f/${fid}`;
}

/** 主题链接 */
export function threadUrl(tid: number): string {
  return `/t/${tid}`;
}

/** 分页链接；page<=1 时返回版块首页地址 */
export function forumPageUrl(fid: number, page: number): string {
  return page <= 1 ? forumUrl(fid) : `${forumUrl(fid)}?page=${page}`;
}

/** 标签页链接 */
export function tagUrl(tagid: number): string {
  return `/tag/${tagid}`;
}

/** 标签分页链接；page<=1 时返回标签首页地址 */
export function tagPageUrl(tagid: number, page: number): string {
  return page <= 1 ? tagUrl(tagid) : `${tagUrl(tagid)}?page=${page}`;
}

/** 搜索页链接（关键词始终走 URL 编码，页码 <=1 省略） */
export function searchPageUrl(keyword: string, page: number): string {
  const params = new URLSearchParams();
  if (keyword !== '') params.set('q', keyword);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query === '' ? '/search' : `/search?${query}`;
}

/** 标题高亮用的 class（总开关关闭时一律空串） */
export function highlightClass(hlight: string, enabled: boolean): string {
  return enabled && hlight.trim() !== '' ? 'hl' : '';
}

/**
 * 标题内联样式（v1.0.20）：`threads.hlight` 存颜色时，列表项标题按该颜色渲染。
 *
 * 只在拿到**已过白名单**的颜色（`#RGB` / `#RRGGBB`）时返回 `color:#xxxxxx`，
 * 其它值（含旧插件遗留的档位数字、任何注入尝试）一律返回空串，交给普通样式渲染。
 */
export function hlightInlineStyle(color: string | undefined, bold = false): string {
  const value = (color ?? '').trim();
  let css = '';
  if (/^#[0-9a-fA-F]{6}$/.test(value)) css = `color:${value}`;
  else if (/^#[0-9a-fA-F]{3}$/.test(value)) css = `color:${value}`;
  if (css === '') return '';
  // 旧站 huux_hlight 的 `hlight_sNw: 700`：高亮可同时加粗
  return bold ? `${css};font-weight:700` : css;
}

/** 旧站 huux_hlight 的 5 档配色 / 字重（`highlight.conf` 解析结果；下标 0 = 1 档） */
export interface LegacyHighlightSlot {
  readonly color: string;
  readonly weight: number;
}

/**
 * 解析一条主题的高亮样式。
 *
 * 三种来源，按优先级：
 * 1. `hlight` 是合法颜色（`#RGB` / `#RRGGBB`）→ 直接用它，加粗看 `hlight_bold`；
 * 2. `hlight` 是旧站遗留档位 `1`–`5` → 按 `highlight.conf` 对应档位的颜色与字重（`>=600` 算粗体）；
 * 3. 其它（空串、'0'、非法值）→ 不高亮。
 */
export function resolveHlight(
  raw: string | undefined,
  bold: boolean | number | undefined,
  legacy: readonly LegacyHighlightSlot[] | undefined,
): { color: string; bold: boolean } {
  const value = (raw ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value) || /^#[0-9a-fA-F]{3}$/.test(value)) {
    return { color: value, bold: bold === true || bold === 1 };
  }
  if (/^[1-5]$/.test(value) && legacy !== undefined) {
    const slot = legacy[Number(value) - 1];
    if (slot !== undefined && slot.color !== '') {
      return { color: slot.color, bold: slot.weight >= 600 };
    }
  }
  return { color: '', bold: false };
}

/** 精华等级对应的图标类名（旧站三级精华：淡蓝 / 金 / 红，见 xn_digest） */
export function digestIconClass(digest: number): string {
  if (!Number.isFinite(digest) || digest <= 0) return '';
  return `icon-digest-${Math.min(3, Math.floor(digest))}`;
}

/** 精华等级文案（title 提示用） */
export function digestTitle(digest: number): string {
  switch (digest) {
    case 1:
      return '一级精华';
    case 2:
      return '二级精华';
    case 3:
      return '三级精华';
    default:
      return '';
  }
}

/** 置顶文案（旧站 icon-top-1 版块置顶 / icon-top-3 全局置顶） */
export function topTitle(top: number): string {
  if (top === 3) return '全局置顶';
  if (top === 1) return '版块置顶';
  return '';
}

/** 置顶图标类名；0 返回空串（不渲染图标） */
export function topIconClass(top: number): string {
  if (top === 3) return 'icon-top-3';
  if (top >= 1) return 'icon-top-1';
  return '';
}

/** 高亮切分结果：`hit=true` 的片段由视图渲染成 `<mark>` */
export interface HighlightSegment {
  readonly text: string;
  readonly hit: boolean;
}

/**
 * 按关键词切分文本（大小写不敏感），供 JSX 分段渲染高亮。
 *
 * 只做切分、不做任何 HTML 处理：片段交给 JSX 子节点自动转义。
 * 大小写折叠改变长度时（少数 Unicode 字符）退回整段不高亮，避免切错位置。
 */
export function splitHighlight(text: string, keyword: string): HighlightSegment[] {
  const needle = keyword.trim();
  if (needle === '' || text === '') return [{ text, hit: false }];

  const haystack = text.toLowerCase();
  const lower = needle.toLowerCase();
  if (haystack.length !== text.length || lower.length !== needle.length) return [{ text, hit: false }];

  const segments: HighlightSegment[] = [];
  let from = 0;
  let index = haystack.indexOf(lower);
  while (index !== -1) {
    if (index > from) segments.push({ text: text.slice(from, index), hit: false });
    segments.push({ text: text.slice(index, index + needle.length), hit: true });
    from = index + needle.length;
    index = haystack.indexOf(lower, from);
  }
  if (segments.length === 0) return [{ text, hit: false }];
  if (from < text.length) segments.push({ text: text.slice(from), hit: false });
  return segments;
}

/** 站点默认图标（1.0.26 起 /img/* 路由已下线，改用 static 下的通用图标） */
export const DEFAULT_ICON = '/static/img/forum.png';

/** 限制上传/外链图标只走站内相对路径或 http(s) */
export function iconUrl(icon: string): string {
  const value = icon.trim();
  if (value === '') return DEFAULT_ICON;
  if (value.startsWith('/')) return value;
  if (/^https?:\/\//i.test(value)) return value;
  // 旧数据里可能有不带前导斜杠的 img/... 写法
  if (/^img\//i.test(value)) return `/${value}`;
  // 1.0.26 起站点运营图前缀 /media/...（同样按站内路径放行）
  if (/^media\//i.test(value)) return `/${value}`;
  return DEFAULT_ICON;
}

/**
 * 链接地址白名单（AUD-021）：只放行 http(s) 与站内相对路径，其余（javascript:、data:、
 * 协议相对 //、反斜杠变体）一律回落 `#`。导入层也有同样校验，视图层是最后一道。
 */
export function safeLinkUrl(url: string): string {
  const value = (url ?? '').trim();
  if (value === '') return '#';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) return value;
  return '#';
}

/** 外链目标窗口：只允许 _blank / _self */
export function linkTarget(target: string): string {
  return target === '_self' ? '_self' : '_blank';
}
