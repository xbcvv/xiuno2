/**
 * 后台运行期表结构（会话 + 登录失败计数）。
 *
 * 这两张表属于运行期状态，不进 `src/schema.sql` 的 14 张业务表清单：
 * - `sessions`：服务端会话，sid 由 `crypto.randomBytes(32)` 生成，TTL 7 天；
 * - `login_attempts`：登录失败限速（按 IP + 10 分钟窗口滚动）。
 *
 * 全部 CREATE 语句幂等，由 `createApp()` 在装配时执行，
 * 既有存量数据库（schema version 1）无需迁移即可获得新表。
 */

import type { AppDatabase } from '../db.js';

/** 会话有效期（秒）：7 天 */
export const SESSION_TTL_SECONDS = 7 * 24 * 3600;

/** 登录失败限速窗口（秒）：10 分钟 */
export const LOGIN_WINDOW_SECONDS = 10 * 60;

/** 窗口内允许的失败次数（第 5 次失败后锁定到窗口结束） */
export const LOGIN_MAX_FAILURES = 5;

/** 会话 cookie 名 */
export const SESSION_COOKIE = 'xiuno2_sid';

/** CSRF cookie 名（double-submit：cookie 与表单字段必须一致） */
export const CSRF_COOKIE = 'xiuno2_csrf';

/** CSRF 表单隐藏字段名 */
export const CSRF_FIELD = '_csrf';

export const ADMIN_TABLES = ['sessions', 'login_attempts'] as const;

const ADMIN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  uid        INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
  ip         TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions (uid);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip         TEXT PRIMARY KEY,
  failures   INTEGER NOT NULL DEFAULT 0,
  first_at   INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
`;

/**
 * 建后台运行期表（幂等）。
 *
 * @param db 已打开的数据库连接
 */
export function ensureAdminSchema(db: AppDatabase): void {
  db.exec(ADMIN_SCHEMA_SQL);
}

/** 当前时间（Unix 秒） */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
