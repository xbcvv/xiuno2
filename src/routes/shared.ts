/**
 * 路由间的共用查询与前台统一装配。
 *
 * - `loadSiteInfo` / `loadHighlight`：后台设置 → 前台视图的唯一入口，每次请求现读（无缓存）；
 * - `loadHeaderLinks`：顶部导航链接；
 * - `guardRead`：阅读权限闸门（游客可读 / 最低积分），命中即返回可直出的响应。
 */

import type { Context } from 'hono';
import type { AppDatabase } from '../db.js';
import type { LinkRow } from '../repo.js';
import { listForums } from '../repo.js';
import { readSetting } from '../settings.js';
import { evaluateReadAccess, readBooleanSetting } from '../access.js';
import { htmlResponseOf } from '../app.js';
import { ErrorPage } from '../views/error.js';
import {
  DEFAULT_SITE_NAME,
  type HighlightStyle,
  type LayoutUser,
  type NavForum,
  type SiteInfo,
} from '../views/layout.js';
import { sessionUserFromRequest, type SessionUser } from '../session.js';
import { avatarUrlOf } from '../avatar.js';

/** 顶部导航链接（slot='header'） */
export function loadHeaderLinks(db: AppDatabase): LinkRow[] {
  return db
    .prepare(
      "SELECT id, slot, group_id, title, url, icon, sort, clicks, target, visible FROM links WHERE slot = ? AND visible = ? ORDER BY sort DESC, id ASC",
    )
    .all('header', 1) as LinkRow[];
}

/**
 * 顶部导航的版块列表（所有前台页面共用同一份，保证导航不随页面变化）。
 *
 * 旧实现里版块页/帖子页只传入「当前版块」一项，导致点进版块后其它版块从导航消失。
 * 现在统一按后台排序取全部可见版块；隐藏版块不出现。
 */
export function loadNavForums(db: AppDatabase): NavForum[] {
  return listForums(db, { onlyVisible: true }).map((forum) => ({ fid: forum.fid, name: forum.name }));
}

/** 默认版块图标（旧站 `view/img/forum.png`，本项目随 public 发布） */
export const DEFAULT_FORUM_ICON = '/static/img/forum.png';

/**
 * 版块图标地址（v1.0.19）：存库时已按白名单校验，这里再做一次兜底，
 * 空值或非法值一律回落默认图标。
 */
export function forumIconUrl(icon: string | undefined): string {
  const value = (icon ?? '').trim();
  if (value === '') return DEFAULT_FORUM_ICON;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/img/') && !value.startsWith('//') && !value.includes('\\')) return value;
  return DEFAULT_FORUM_ICON;
}

/** 今日（本地时区）0 点对应的秒级时间戳 */
export function todayStartSeconds(now: Date = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return Math.floor(start.getTime() / 1000);
}

/** 站点信息：`site.name` 为空时回落 `xiuno2`（TASK-005 A 节） */
export function loadSiteInfo(db: AppDatabase): SiteInfo {
  const name = readSetting(db, 'site.name').trim();
  return {
    name: name === '' ? DEFAULT_SITE_NAME : name,
    image: safeImageUrl(readSetting(db, 'site.image').trim()),
    description: readSetting(db, 'site.description').trim(),
    keywords: readSetting(db, 'site.keywords').trim(),
    icp: readSetting(db, 'site.icp').trim(),
    footer: readSetting(db, 'site.footer').trim(),
  };
}

/** 站点图片地址白名单：站内绝对路径 `/...` 或 http(s) 外链；其它一律丢弃 */
function safeImageUrl(raw: string): string {
  if (raw === '') return '';
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  return '';
}

/**
 * 高亮样式值白名单：`#rgb` / `#rrggbb` / `#rrggbbaa` 或 CSS 颜色名。
 *
 * 其余值（含 `red;}body{display:none` 这类注入尝试）一律忽略，返回空串。
 */
export function normalizeHighlightColor(raw: string): string {
  const value = (raw ?? '').trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) return value;
  if (/^[a-zA-Z]{3,20}$/.test(value)) return value.toLowerCase();
  return '';
}

/**
 * 解析旧站 `highlight.conf`（迁移时原样搬进 settings 表的 JSON 文本）。
 *
 * 形状：`{"hlight_s1c":"#FF0000","hlight_s1w":"700","hlight_s1n":"重要", ... 共 5 档}`。
 * 解析失败或字段缺失时回落空数组 —— 旧档位数字就按「不高亮」显示，不报错。
 */
function parseLegacyHighlights(raw: string): Array<{ color: string; weight: number }> {
  if (raw.trim() === '') return [];
  let conf: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    conf = parsed as Record<string, unknown>;
  } catch {
    return [];
  }
  const slots: Array<{ color: string; weight: number }> = [];
  for (let level = 1; level <= 5; level += 1) {
    const color = normalizeHighlightColor(String(conf[`hlight_s${level}c`] ?? ''));
    const weight = Number(conf[`hlight_s${level}w`] ?? 0);
    slots.push({ color, weight: Number.isFinite(weight) ? weight : 0 });
  }
  return slots;
}

/** 高亮设置（开关 + 已校验颜色 + 旧档位配色表） */
export function loadHighlight(db: AppDatabase): HighlightStyle {
  return {
    enabled: readBooleanSetting(db, 'highlight.enable', true),
    color: normalizeHighlightColor(readSetting(db, 'highlight.style')),
    legacy: parseLegacyHighlights(readSetting(db, 'highlight.conf')),
  };
}

/**
 * 严格解析页码：未提供 → 1；非 `^\d+$` 或 <1 → `undefined`（调用方 404）。
 *
 * 铁律 7：页码非 `^\d+$` 一律 404，不做静默回落。
 */
export function parseStrictPage(raw: string | undefined): number | undefined {
  if (raw === undefined) return 1;
  if (!/^\d+$/.test(raw)) return undefined;
  const page = Number(raw);
  if (!Number.isSafeInteger(page) || page < 1) return undefined;
  return page;
}

/** 积分不足提示文案（测试断言用） */
export const CREDITS_DENIED_TEXT = '积分不足';

/** 用当前站点设置渲染统一错误页（404 / 403 等） */
export function renderErrorPage(c: Context, db: AppDatabase, status: number, message: string): Response {
  return htmlResponseOf(c, 
    ErrorPage({
      status,
      message,
      headerLinks: loadHeaderLinks(db),
      site: loadSiteInfo(db),
      highlight: loadHighlight(db),
    }),
    status,
  );
}

/**
 * 阅读权限闸门：返回 `undefined` 表示放行，否则返回应当直出的响应。
 *
 * 403 用统一错误页（自带「返回首页」链接），302 跳登录并带上 `next`。
 */
export async function guardRead(db: AppDatabase, c: Context): Promise<Response | undefined> {
  const access = evaluateReadAccess(db, c);
  if (access.ok) return undefined;

  if (access.kind === 'login') return c.redirect(access.location, 302);

  const site = loadSiteInfo(db);
  const highlight = loadHighlight(db);

  return htmlResponseOf(c, 
    ErrorPage({
      status: 403,
      message: `${CREDITS_DENIED_TEXT}：访问这里需要 ${access.required} 积分，你当前有 ${access.credits} 积分。`,
      site,
      highlight,
    }),
    403,
  );
}

/**
 * 前台视图的登录态：`undefined` 表示游客（导航显示「登录」）。
 *
 * 与后台共用同一会话，因此登录后台后前台同样显示已登录。
 */
export function layoutUserOf(db: AppDatabase, c: Context): LayoutUser | undefined {
  const user: SessionUser | undefined = sessionUserFromRequest(db, c);
  if (user === undefined) return undefined;
  return { uid: user.uid, username: user.username, avatarUrl: avatarUrlOf(user.uid, user.avatar), isAdmin: user.isAdmin };
}

/**
 * 版主操作成功后回列表页的 flash 文案（`?notice=deleted` 等短代码 → 中文）。
 *
 * 只用固定白名单，绝不回显任意字符串，避免把用户输入带进页面。
 */
export function noticeText(code: string | undefined): string | undefined {
  switch (code) {
    case 'deleted':
      return '已删除。';
    case 'digest':
      return '精华已更新。';
    case 'top':
      return '置顶已更新。';
    case 'closed':
      return '主题已关闭，无法回复。';
    case 'opened':
      return '主题已打开。';
    case 'moved':
      return '主题已移动。';
    case 'managed':
      return '精华 / 置顶 / 标题样式已更新。';
    default:
      return undefined;
  }
}
