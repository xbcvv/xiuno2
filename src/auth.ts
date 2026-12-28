/**
 * 密码哈希与校验。
 *
 * 本项目不引入外部依赖，密码统一用 Node 内置 `crypto.scryptSync`：
 *   `scrypt$<saltHex>$<hashHex>`（salt 16 字节，hash 64 字节）
 *
 * 兼容旧库：迁移来的用户是 `legacy-md5`（`md5(明文 + salt)`）。
 * 校验通过后立即升级为 scrypt（`upgradeIfLegacy`），旧盐随之清空。
 */

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** scrypt 参数：N=16384, r=8, p=1（Node 默认上限内，单次约几十毫秒） */
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;

/** 密码算法标识 */
export const ALGO_SCRYPT = 'scrypt';
export const ALGO_LEGACY_MD5 = 'legacy-md5';

/** 密码最短长度（后台建号 / 改密统一） */
export const MIN_PASSWORD_LENGTH = 8;
/** 密码最长长度（防超长输入拖垮 scrypt） */
export const MAX_PASSWORD_LENGTH = 200;

/** 生成 scrypt 格式哈希 */
export function hashPassword(password: string): string {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `${ALGO_SCRYPT}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/** 常量时间比较：两侧长度不等直接 false（不泄漏长度差以外的信息） */
function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

/** 旧站公式：md5(明文 + salt) 的 32 位 hex */
export function legacyMd5(password: string, salt: string): string {
  return createHash('md5').update(password + salt, 'utf8').digest('hex');
}

/**
 * 校验 scrypt 格式哈希。
 *
 * @returns 格式非法或密码不符时 false
 */
export function verifyScrypt(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [algo, saltHex, hashHex] = parts;
  if (algo !== ALGO_SCRYPT || saltHex === undefined || hashHex === undefined) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;

  let salt: Buffer;
  try {
    salt = Buffer.from(saltHex, 'hex');
  } catch {
    return false;
  }
  if (salt.byteLength === 0) return false;

  let expected: Buffer;
  try {
    expected = Buffer.from(hashHex, 'hex');
  } catch {
    return false;
  }
  if (expected.byteLength === 0) return false;

  const actual = scryptSync(password, salt, expected.byteLength);
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected);
}

/** 登录时的用户凭证快照（只取校验所需字段） */
export interface CredentialRow {
  readonly uid: number;
  readonly password_hash: string;
  readonly legacy_salt: string | null;
  readonly password_algo: string;
}

/**
 * 校验密码。
 *
 * - `password_algo = 'scrypt'`：按 scrypt 校验；
 * - `password_algo = 'legacy-md5'`：按 `md5(明文 + legacy_salt)` 校验；
 * - 其他算法值一律拒绝（不做猜测）。
 */
export function verifyPassword(password: string, row: CredentialRow): boolean {
  if (password === '' || password.length > MAX_PASSWORD_LENGTH) return false;

  if (row.password_algo === ALGO_SCRYPT) {
    return verifyScrypt(password, row.password_hash);
  }
  if (row.password_algo === ALGO_LEGACY_MD5) {
    const salt = row.legacy_salt ?? '';
    if (!/^[0-9a-f]{1,32}$/i.test(row.password_hash)) return false;
    return safeEqualHex(legacyMd5(password, salt), row.password_hash.toLowerCase());
  }
  return false;
}

/** 判断是否需要升级（旧 md5 或算法标识不认识） */
export function needsUpgrade(row: CredentialRow): boolean {
  return row.password_algo !== ALGO_SCRYPT;
}

export interface UpgradeTarget {
  /** 执行 UPDATE 的最小接口（便于单测注入） */
  run(sql: string, params: ReadonlyArray<string | number | null>): void;
}

/**
 * 明文密码校验通过后，把旧哈希升级为 scrypt 并清空旧盐。
 *
 * @returns 是否实际执行了升级
 */
export function upgradeIfLegacy(password: string, row: CredentialRow, target: UpgradeTarget): boolean {
  if (!needsUpgrade(row)) return false;
  const hash = hashPassword(password);
  target.run('UPDATE users SET password_hash = ?, password_algo = ?, legacy_salt = NULL WHERE uid = ?', [
    hash,
    ALGO_SCRYPT,
    row.uid,
  ]);
  return true;
}

/** 密码强度校验（只给统一文案，不泄漏具体规则细节给攻击者比对） */
export function validatePasswordPolicy(password: string): { ok: true } | { ok: false; error: string } {
  if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, error: `密码至少 ${MIN_PASSWORD_LENGTH} 个字符` };
  if (password.length > MAX_PASSWORD_LENGTH) return { ok: false, error: `密码不能超过 ${MAX_PASSWORD_LENGTH} 个字符` };
  if (/^\s|\s$/.test(password)) return { ok: false, error: '密码首尾不能是空白字符' };
  return { ok: true };
}

/** 用户名规则：3-20 字，中英文数字下划线连字符 */
export const USERNAME_PATTERN = /^[\w\u4e00-\u9fa5-]{3,20}$/u;

export function validateUsername(username: string): { ok: true } | { ok: false; error: string } {
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, error: '用户名需 3-20 个字符，可用中英文、数字、下划线、连字符' };
  }
  return { ok: true };
}
