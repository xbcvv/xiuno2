/**
 * 后台账号管理：首个管理员创建、是否已有管理员、登录成功后的记账。
 *
 * 首个管理员用事务创建（唯一性由 username/email 唯一索引兜底），
 * 建号后 `gid` 置管理员组，保证 `/admin/setup` 之后立即返回 409。
 */

import type { AppDatabase } from '../db.js';
import {
  ALGO_SCRYPT,
  MAX_PASSWORD_LENGTH,
  hashPassword,
  validatePasswordPolicy,
  validateUsername,
} from '../auth.js';
import { ADMIN_GIDS } from '../session.js';

/** 管理员组 gid（与旧站保持一致） */
export const ADMIN_GID = ADMIN_GIDS[0] ?? 1;

/** 是否已存在管理员（按 gid 判定，不按用户名） */
export function hasAdmin(db: AppDatabase): boolean {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM users WHERE gid IN (${ADMIN_GIDS.map(() => '?').join(',')})`)
    .get(...ADMIN_GIDS) as { n: number } | undefined;
  return (row?.n ?? 0) > 0;
}

/** 是否存在任意用户 */
export function hasAnyUser(db: AppDatabase): boolean {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number } | undefined;
  return (row?.n ?? 0) > 0;
}

export interface CreateAdminInput {
  readonly username: string;
  readonly email: string;
  readonly password: string;
}

export type CreateAdminResult =
  | { ok: true; uid: number }
  | { ok: false; status: 400 | 409; error: string };

/** 邮箱粗校验（不追求 RFC 完备，只挡明显非法值） */
export function isValidEmail(email: string): boolean {
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(email) && email.length <= 120;
}

/**
 * 创建首个管理员。
 *
 * 全程在一个事务内完成：抢先检查 → 插用户 → 回读 uid。
 * 已有管理员时返回 409（不覆盖、不改现有账号）。
 */
export function createFirstAdmin(db: AppDatabase, input: CreateAdminInput): CreateAdminResult {
  if (hasAdmin(db)) return { ok: false, status: 409, error: '管理员已存在，初始化入口已关闭' };

  const username = input.username.trim();
  const email = input.email.trim().toLowerCase();

  const nameCheck = validateUsername(username);
  if (!nameCheck.ok) return { ok: false, status: 400, error: nameCheck.error };

  if (!isValidEmail(email)) return { ok: false, status: 400, error: '请填写有效的邮箱地址' };

  const pwCheck = validatePasswordPolicy(input.password);
  if (!pwCheck.ok) return { ok: false, status: 400, error: pwCheck.error };

  const hash = hashPassword(input.password);
  const now = Math.floor(Date.now() / 1000);

  try {
    const run = db.transaction((): number => {
      if (hasAdmin(db)) throw new Error('ADMIN_EXISTS');
      const existing = db
        .prepare('SELECT uid FROM users WHERE username = ? OR email = ?')
        .get(username, email) as { uid: number } | undefined;
      if (existing !== undefined) throw new Error('USER_EXISTS');

      const info = db
        .prepare(
          `INSERT INTO users (gid, email, username, password_hash, legacy_salt, password_algo, create_date, create_ip)
           VALUES (?, ?, ?, ?, NULL, ?, ?, 0)`,
        )
        .run(ADMIN_GID, email, username, hash, ALGO_SCRYPT, now);
      return Number(info.lastInsertRowid);
    });
    return { ok: true, uid: run() };
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ADMIN_EXISTS') return { ok: false, status: 409, error: '管理员已存在，初始化入口已关闭' };
    if (code === 'USER_EXISTS') return { ok: false, status: 400, error: '用户名或邮箱已被占用' };
    return { ok: false, status: 400, error: '创建失败，请检查输入后重试' };
  }
}

/** 登录成功后更新用户登录记账 */
export function touchLogin(db: AppDatabase, uid: number, ip: number): void {
  db.prepare(
    'UPDATE users SET login_date = ?, login_ip = ?, logins = logins + 1 WHERE uid = ?',
  ).run(Math.floor(Date.now() / 1000), ip, uid);
}

/** IPv4 点分转整数（旧站 login_ip/create_ip 是整数列）；非法输入返回 0 */
export function ipToInt(ip: string): number {
  const parts = ip.split('.');
  if (parts.length !== 4) return 0;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return 0;
    const num = Number(part);
    if (num > 255) return 0;
    value = value * 256 + num;
  }
  return value;
}

/* ------------------------- 账号列表与维护（后台） ------------------------- */

/** 后台账号列表的一行（绝不包含任何口令字段） */
export interface AccountRow {
  readonly uid: number;
  readonly username: string;
  readonly email: string;
  readonly gid: number;
  readonly mobile: string;
  readonly passwordAlgo: string;
  readonly createDate: number;
  readonly loginDate: number;
  readonly logins: number;
  /** 头像时间戳（空串 = 未设置；URL 由 avatarUrlOf 动态生成） */
  readonly avatar: string;
}

/** 列出全部账号（管理员在前，再按 uid 升序） */
export function listAccounts(db: AppDatabase): AccountRow[] {
  const rows = db
    .prepare(
      `SELECT uid, username, email, gid, mobile, password_algo, create_date, login_date, logins,
              COALESCE(avatar, '') AS avatar
         FROM users ORDER BY gid IN (${ADMIN_GIDS.map(() => '?').join(',')}) DESC, uid ASC`,
    )
    .all(...ADMIN_GIDS) as Array<{
    uid: number;
    username: string;
    email: string;
    gid: number;
    mobile: string;
    password_algo: string;
    create_date: number;
    login_date: number;
    logins: number;
    avatar: string;
  }>;
  return rows.map((row) => ({
    uid: row.uid,
    username: row.username,
    email: row.email,
    gid: row.gid,
    mobile: row.mobile,
    passwordAlgo: row.password_algo,
    createDate: row.create_date,
    loginDate: row.login_date,
    logins: row.logins,
    avatar: row.avatar,
  }));
}

/** 按 uid 取账号（不含口令） */
export function getAccount(db: AppDatabase, uid: number): AccountRow | undefined {
  return listAccounts(db).find((row) => row.uid === uid);
}

/** 管理员组人数（用于「最后一个管理员」保护） */
export function countAdmins(db: AppDatabase): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM users WHERE gid IN (${ADMIN_GIDS.map(() => '?').join(',')})`)
    .get(...ADMIN_GIDS) as { n: number } | undefined;
  return row?.n ?? 0;
}

export type AccountResult = { ok: true; uid: number } | { ok: false; error: string };

/** 后台维护表单的原始输入（全部为字符串，来自 POST） */
export interface AccountForm {
  readonly username: string;
  readonly email: string;
  readonly mobile: string;
  /** 勾选为 true（表单单选/多选的值由调用方转布尔） */
  readonly isAdmin: boolean;
  /** 空串表示「不修改密码」 */
  readonly password: string;
  readonly password2: string;
}

const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;

/** 校验新密码（两次一致 + 策略）；空串表示不修改 */
function checkNewPassword(password: string, password2: string): { ok: true; hash?: string } | { ok: false; error: string } {
  if (password === '') {
    if (password2 !== '') return { ok: false, error: '两次输入的密码不一致' };
    return { ok: true };
  }
  if (password.length > MAX_PASSWORD_LENGTH) return { ok: false, error: `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符` };
  if (password !== password2) return { ok: false, error: '两次输入的密码不一致' };
  const policy = validatePasswordPolicy(password);
  if (!policy.ok) return { ok: false, error: policy.error };
  return { ok: true, hash: hashPassword(password) };
}

/**
 * 修改账号。
 *
 * 规则：
 * - 用户名唯一、邮箱唯一（排除自己）；
 * - 管理员降级 / 改邮箱时，必须保留至少一个管理员，且不能让自己失去唯一的管理员入口；
 * - 密码留空表示不改；改密后清空该账号全部会话（旧会话立即失效）。
 */
export function updateAccount(db: AppDatabase, uid: number, form: AccountForm): AccountResult {
  const current = getAccount(db, uid);
  if (current === undefined) return { ok: false, error: '账号不存在' };

  const username = form.username.trim();
  const email = form.email.trim().toLowerCase();
  const mobile = form.mobile.trim().slice(0, 32);

  const nameCheck = validateUsername(username);
  if (!nameCheck.ok) return { ok: false, error: nameCheck.error };
  if (!isValidEmail(email)) return { ok: false, error: '请填写有效的邮箱地址' };
  if (mobile !== '' && !/^[0-9+\-\s()]{3,32}$/.test(mobile)) return { ok: false, error: '手机号格式不正确' };

  const password = checkNewPassword(form.password, form.password2);
  if (!password.ok) return { ok: false, error: password.error };

  const targetGid = form.isAdmin ? ADMIN_GID : 0;
  const wasAdmin = ADMIN_GIDS.includes(current.gid);
  if (wasAdmin && !form.isAdmin && countAdmins(db) <= 1) {
    return { ok: false, error: '至少要保留一个管理员账号，无法取消最后一个管理员' };
  }

  const clash = db
    .prepare('SELECT uid, username, email FROM users WHERE (username = ? OR email = ?) AND uid <> ?')
    .get(username, email, uid) as { uid: number; username: string; email: string } | undefined;
  if (clash !== undefined) {
    return { ok: false, error: clash.username === username ? '用户名已被占用' : '邮箱已被占用' };
  }

  try {
    db.transaction(() => {
      db.prepare('UPDATE users SET username = ?, email = ?, mobile = ?, gid = ? WHERE uid = ?').run(
        username,
        email,
        mobile,
        targetGid,
        uid,
      );
      if (password.hash !== undefined) {
        db.prepare(
          "UPDATE users SET password_hash = ?, password_algo = ?, legacy_salt = NULL WHERE uid = ?",
        ).run(password.hash, ALGO_SCRYPT, uid);
        destroySessionsOfUser(db, uid);
      }
    })();
  } catch {
    return { ok: false, error: '保存失败，请检查输入后重试' };
  }
  return { ok: true, uid };
}

/** 删掉某账号的全部会话（改密 / 停用后立即踢下线） */
export function destroySessionsOfUser(db: AppDatabase, uid: number): number {
  return db.prepare('DELETE FROM sessions WHERE uid = ?').run(uid).changes;
}

/**
 * 删除账号。
 *
 * - 不能删自己；
 * - 不能删掉最后一个管理员；
 * - 连同其会话一起删除。
 */
export function deleteAccount(
  db: AppDatabase,
  uid: number,
  options: { readonly selfUid: number },
): { ok: true } | { ok: false; error: string } {
  if (uid === options.selfUid) return { ok: false, error: '不能删除当前登录的账号' };
  const target = getAccount(db, uid);
  if (target === undefined) return { ok: false, error: '账号不存在' };
  if (ADMIN_GIDS.includes(target.gid) && countAdmins(db) <= 1) {
    return { ok: false, error: '至少要保留一个管理员账号，无法删除最后一个管理员' };
  }
  db.transaction(() => {
    destroySessionsOfUser(db, uid);
    db.prepare('DELETE FROM users WHERE uid = ?').run(uid);
  })();
  return { ok: true };
}

/** 表单 → AccountForm 的布尔归一（单选框 `role=admin` / `role=user`） */
export function parseRole(raw: string | undefined): boolean {
  return raw === 'admin';
}

/** 邮箱是否合法（与创建首个管理员同一口径） */
export { EMAIL_PATTERN };
