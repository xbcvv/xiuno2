/**
 * 前台阅读权限（read.guestRead / read.minCredits）与登录回跳路径校验。
 *
 * 铁律：
 * - 设置一律经 `settings.readSetting` 读取（不直接 SQL 查 settings 表），每请求现读、不加缓存；
 * - 本模块只做判定，不渲染页面（403 由路由层用统一错误页输出）；
 * - `next` 回跳只允许站内以单个 `/` 开头的相对路径，其余一律回落到 fallback。
 */

import type { Context } from 'hono';
import type { AppDatabase } from './db.js';
import { readSetting } from './settings.js';
import { sessionUserFromRequest, type SessionUser } from './session.js';

/** 布尔设置：只认 1/true/on/yes（后台按 0/1 存） */
export function readBooleanSetting(db: AppDatabase, key: string, fallback: boolean): boolean {
  const raw = readSetting(db, key).trim().toLowerCase();
  if (raw === '') return fallback;
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

/** 非负整数设置：非法值回落 fallback */
export function readNumberSetting(db: AppDatabase, key: string, fallback: number): number {
  const raw = readSetting(db, key).trim();
  if (!/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : fallback;
}

/** 登录回跳地址的默认落点 */
export const LOGIN_REDIRECT_FALLBACK = '/admin';

/**
 * 校验 `next` 回跳路径。
 *
 * 放行：以单个 `/` 开头的站内相对路径（如 `/t/12`、`/f/1?page=2`）。
 * 拒绝：空值、`//host` 协议相对地址、含反斜杠（`\evil`、`/\evil`）、
 *       控制字符、以及任何不以 `/` 开头的写法（`http://…`、`javascript:…`）。
 */
export function sanitizeNextPath(raw: string | undefined | null, fallback = LOGIN_REDIRECT_FALLBACK): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (value === '' || value.length > 512) return fallback;
  if (!value.startsWith('/')) return fallback;
  if (value.startsWith('//')) return fallback;
  if (value.includes('\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}

/** 当前请求的站内路径（含查询串），用于拼 `next` */
export function currentPath(c: Context): string {
  try {
    const url = new URL(c.req.url);
    return `${url.pathname}${url.search}`;
  } catch {
    return c.req.path;
  }
}

/** 生成登录地址（next 已编码） */
export function loginLocation(c: Context): string {
  return `/login?next=${encodeURIComponent(sanitizeNextPath(currentPath(c), '/'))}`;
}

/** 读取用户积分（不存在的用户按 0 处理） */
export function userCredits(db: AppDatabase, uid: number): number {
  const row = db.prepare('SELECT credits FROM users WHERE uid = ?').get(uid) as { credits: number } | undefined;
  return typeof row?.credits === 'number' ? row.credits : 0;
}

/** 阅读权限判定结果 */
export type ReadAccess =
  | { readonly ok: true; readonly user: SessionUser | undefined; readonly credits: number }
  | { readonly ok: false; readonly kind: 'login'; readonly location: string }
  | { readonly ok: false; readonly kind: 'credits'; readonly credits: number; readonly required: number };

/**
 * 判定当前请求能否阅读站点内容。
 *
 * 顺序：
 * 1. 游客且 `read.guestRead=false` → 跳登录（带 next）；
 * 2. 游客且要求最低积分（>0）→ 跳登录（游客凭 0 积分永远不达标，登录是唯一出路）；
 * 3. 已登录非管理员且 `credits < read.minCredits` → 积分不足；
 * 4. 管理员始终放行。
 */
export function evaluateReadAccess(db: AppDatabase, c: Context): ReadAccess {
  const user = sessionUserFromRequest(db, c);
  const required = readNumberSetting(db, 'read.minCredits', 0);

  if (user === undefined) {
    if (!readBooleanSetting(db, 'read.guestRead', true)) {
      return { ok: false, kind: 'login', location: loginLocation(c) };
    }
    if (required > 0) return { ok: false, kind: 'login', location: loginLocation(c) };
    return { ok: true, user: undefined, credits: 0 };
  }

  const credits = userCredits(db, user.uid);
  if (!user.isAdmin && credits < required) {
    return { ok: false, kind: 'credits', credits, required };
  }
  return { ok: true, user, credits };
}
