/**
 * 会话、CSRF 与登录限速。
 *
 * 设计：
 * - 会话落 `sessions` 表（DB 表，不引入新依赖），sid = 32 字节随机数的 hex；
 * - cookie 一律 `HttpOnly` + `SameSite=Lax`（HTTPS 下再加 `Secure`）；
 * - CSRF 用 double-submit：`xiuno2_csrf` cookie（`HttpOnly:false`，页面可读）
 *   必须与 POST 表单隐藏字段 `_csrf` 相等；
 * - 登录失败按 IP 计数，窗口 10 分钟、上限 5 次。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { AppDatabase } from './db.js';
import {
  CSRF_COOKIE,
  CSRF_FIELD,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_SECONDS,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  ensureAdminSchema,
  nowSeconds,
} from './admin/schema.js';

/** 会话视图 */
export interface SessionRow {
  readonly sid: string;
  readonly uid: number;
  readonly created_at: number;
  readonly expires_at: number;
  readonly ip: string;
}

/** 当前登录用户 */
export interface SessionUser {
  readonly uid: number;
  readonly username: string;
  readonly gid: number;
  readonly email: string;
  readonly avatar: string;
  /** 是否为管理员（gid 属于管理员组） */
  readonly isAdmin: boolean;
}

/** 管理员组：旧站 gid=1 为管理员 */
export const ADMIN_GIDS: readonly number[] = [1];

/** 新版 cookie 名（与 huno 内置无关，本模块自管） */
export const ADMIN_SESSION_COOKIE = SESSION_COOKIE;
export const ADMIN_CSRF_COOKIE = CSRF_COOKIE;

/** 生成随机 hex（默认 32 字节 = 64 hex） */
export function randomHex(bytes = 32): string {
  return randomBytes(bytes).toString('hex');
}

/** 常量时间字符串比较（CSRF 用） */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

/* ------------------------------ 会话 ------------------------------ */

/** 创建会话并返回 sid */
export function createSession(db: AppDatabase, uid: number, ip: string): string {
  ensureAdminSchema(db);
  const sid = randomHex(32);
  const now = nowSeconds();
  db.prepare('INSERT INTO sessions (sid, uid, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)').run(
    sid,
    uid,
    now,
    now + SESSION_TTL_SECONDS,
    ip,
  );
  return sid;
}

/** 读取未过期会话；过期或不存在返回 undefined（顺手清理过期行） */
export function readSession(db: AppDatabase, sid: string): SessionRow | undefined {
  if (!/^[0-9a-f]{16,128}$/i.test(sid)) return undefined;
  const row = db
    .prepare('SELECT sid, uid, created_at, expires_at, ip FROM sessions WHERE sid = ?')
    .get(sid) as SessionRow | undefined;
  if (row === undefined) return undefined;
  if (row.expires_at <= nowSeconds()) {
    db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
    return undefined;
  }
  return row;
}

/** 删除会话（注销） */
export function destroySession(db: AppDatabase, sid: string): boolean {
  if (sid === '') return false;
  const info = db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
  return info.changes > 0;
}

/** 清理过期会话（可定时调用；启动时调用一次） */
export function purgeExpiredSessions(db: AppDatabase): number {
  return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowSeconds()).changes;
}

/** 依据会话 sid 取当前用户 */
export function userForSession(db: AppDatabase, sid: string | undefined): SessionUser | undefined {
  if (sid === undefined || sid === '') return undefined;
  const session = readSession(db, sid);
  if (session === undefined) return undefined;

  const row = db
    .prepare('SELECT uid, username, gid, email, avatar FROM users WHERE uid = ?')
    .get(session.uid) as { uid: number; username: string; gid: number; email: string; avatar: string } | undefined;
  if (row === undefined) return undefined;

  return {
    uid: row.uid,
    username: row.username,
    gid: row.gid,
    email: row.email,
    avatar: row.avatar,
    isAdmin: ADMIN_GIDS.includes(row.gid),
  };
}

/** 从请求里取会话用户 */
export function sessionUserFromRequest(db: AppDatabase, c: Context): SessionUser | undefined {
  return userForSession(db, getCookie(c, ADMIN_SESSION_COOKIE));
}

/** 写会话 cookie */
export function setSessionCookie(c: Context, sid: string, secure: boolean): void {
  setCookie(c, ADMIN_SESSION_COOKIE, sid, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    ...(secure ? { secure: true } : {}),
  });
}

/** 清会话 cookie */
export function clearSessionCookie(c: Context, secure: boolean): void {
  setCookie(c, ADMIN_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 0,
    ...(secure ? { secure: true } : {}),
  });
}

/* ------------------------------ CSRF ------------------------------ */

/** 读取或发放 CSRF token（cookie 可被页面 JS 读，用作 double-submit） */
export function ensureCsrfToken(c: Context, secure: boolean): string {
  const existing = getCookie(c, ADMIN_CSRF_COOKIE);
  if (existing !== undefined && /^[0-9a-f]{32,128}$/i.test(existing)) return existing;

  const token = randomHex(32);
  setCookie(c, ADMIN_CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    ...(secure ? { secure: true } : {}),
  });
  return token;
}

/**
 * 校验 POST 的 CSRF：cookie 与表单字段必须同时存在且相等。
 *
 * @param formValue 表单里的 `_csrf` 值（缺失传空串）
 */
export function verifyCsrf(c: Context, formValue: string): boolean {
  const cookie = getCookie(c, ADMIN_CSRF_COOKIE);
  if (cookie === undefined || cookie === '') return false;
  if (formValue === '') return false;
  return constantTimeEqual(cookie, formValue);
}

/** 表单隐藏字段名 */
export const CSRF_HIDDEN_FIELD = CSRF_FIELD;

/* ---------------------------- 登录限速 ---------------------------- */

export type LoginGate = { allowed: true } | { allowed: false; retryAfter: number };

/**
 * 读取某 IP 是否处于锁定状态。
 *
 * 窗口过期自动重置（下一次失败从新窗口开始计数）。
 */
export function loginGate(db: AppDatabase, ip: string): LoginGate {
  ensureAdminSchema(db);
  const row = db
    .prepare('SELECT failures, first_at, locked_until FROM login_attempts WHERE ip = ?')
    .get(ip) as { failures: number; first_at: number; locked_until: number } | undefined;
  if (row === undefined) return { allowed: true };

  const now = nowSeconds();
  if (row.locked_until > now) return { allowed: false, retryAfter: row.locked_until - now };
  if (row.first_at + LOGIN_WINDOW_SECONDS <= now) {
    // 窗口已过期：清掉计数，允许重新尝试
    db.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
    return { allowed: true };
  }
  return { allowed: true };
}

/**
 * 记录一次失败；达到上限时锁定到窗口结束。
 *
 * @returns 剩余可尝试次数（0 表示已锁定）
 */
export function recordLoginFailure(db: AppDatabase, ip: string): number {
  ensureAdminSchema(db);
  const now = nowSeconds();
  const row = db
    .prepare('SELECT failures, first_at, locked_until FROM login_attempts WHERE ip = ?')
    .get(ip) as { failures: number; first_at: number; locked_until: number } | undefined;

  if (row === undefined || row.first_at + LOGIN_WINDOW_SECONDS <= now) {
    db.prepare(
      `INSERT INTO login_attempts (ip, failures, first_at, locked_until) VALUES (?, 1, ?, 0)
       ON CONFLICT(ip) DO UPDATE SET failures = 1, first_at = excluded.first_at, locked_until = 0`,
    ).run(ip, now);
    return LOGIN_MAX_FAILURES - 1;
  }

  const failures = row.failures + 1;
  const lockedUntil = failures >= LOGIN_MAX_FAILURES ? row.first_at + LOGIN_WINDOW_SECONDS : row.locked_until;
  db.prepare('UPDATE login_attempts SET failures = ?, locked_until = ? WHERE ip = ?').run(failures, lockedUntil, ip);
  return Math.max(0, LOGIN_MAX_FAILURES - failures);
}

/** 登录成功后清空该 IP 的失败计数 */
export function clearLoginFailures(db: AppDatabase, ip: string): void {
  db.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
}

/** 请求来源 IP（Hono 的 connInfo 不总是可用，做安全兜底） */
export function clientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    const first = forwarded.split(',')[0]?.trim();
    if (first !== undefined && first !== '') return first.slice(0, 64);
  }
  const real = c.req.header('x-real-ip');
  if (typeof real === 'string' && real.trim() !== '') return real.trim().slice(0, 64);
  try {
    const info = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
    const remote = info?.incoming?.socket?.remoteAddress;
    if (typeof remote === 'string' && remote !== '') return remote;
  } catch {
    // ignore
  }
  return 'unknown';
}

/** 最近登录记录（后台概览用） */
export interface RecentLoginRow {
  readonly username: string;
  readonly login_date: number;
  readonly login_ip: number;
}

export function recentLogins(db: AppDatabase, limit = 5): RecentLoginRow[] {
  const safeLimit = Number.isInteger(limit) && limit > 0 && limit <= 50 ? limit : 5;
  return db
    .prepare(
      `SELECT username, login_date, login_ip FROM users
        WHERE login_date > 0
        ORDER BY login_date DESC
        LIMIT ?`,
    )
    .all(safeLimit) as RecentLoginRow[];
}
