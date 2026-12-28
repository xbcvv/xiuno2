/**
 * 后台测试公共设施：建内存/临时库 + 应用 + 带 cookie 的请求助手。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createDb, type AppDatabase } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { createSession, ensureCsrfToken } from '../src/session.js';
import { ensureAdminSchema, CSRF_COOKIE, SESSION_COOKIE } from '../src/admin/schema.js';

export interface TestEnv {
  db: AppDatabase;
  dataDir: string;
  app: ReturnType<typeof createApp>;
  cleanup: () => void;
}

/** 建临时数据目录 + 数据库 + 应用 */
export function makeEnv(): TestEnv {
  const dataDir = mkdtempSync(join(tmpdir(), 'xiuno2-admin-'));
  const db = createDb({ path: join(dataDir, 'xiuno2.db') });
  ensureAdminSchema(db);
  const app = createApp({ db, dataDir });
  return {
    db,
    dataDir,
    app,
    cleanup: () => {
      if (db.open) db.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** 直接插一个管理员（跳过 setup 流程，用于登录/CSRF 测试） */
export function insertAdmin(
  db: AppDatabase,
  options: { username?: string; email?: string; password?: string; gid?: number } = {},
): { uid: number; username: string; password: string } {
  const username = options.username ?? 'admin';
  const email = options.email ?? 'admin@example.com';
  const password = options.password ?? 'admin-pass-123';
  const info = db
    .prepare(
      `INSERT INTO users (gid, email, username, password_hash, password_algo, create_date)
       VALUES (?, ?, ?, ?, 'scrypt', 0)`,
    )
    .run(options.gid ?? 1, email, username, hashPassword(password));
  return { uid: Number(info.lastInsertRowid), username, password };
}

/** 走真实 setup 流程建首个 admin，并返回携带 cookie 的请求器 */
export async function setupFirstAdmin(env: TestEnv): Promise<{
  client: TestClient;
  uid: number;
}> {
  const client = new TestClient(env);
  const token = await client.primeCsrf('/admin/setup');
  const res = await client.post('/admin/setup', {
    _csrf: token,
    username: 'rootadmin',
    email: 'root@example.com',
    password: 'root-pass-123',
    password2: 'root-pass-123',
  });
  if (res.status !== 302) {
    throw new Error(`setup 失败：${res.status} ${await res.text()}`);
  }
  const row = env.db.prepare('SELECT uid FROM users WHERE username = ?').get('rootadmin') as { uid: number } | undefined;
  return { client, uid: row?.uid ?? 0 };
}

/** 表单编码 */
export function formBody(fields: Readonly<Record<string, string>>): string {
  return new URLSearchParams(fields).toString();
}

/**
 * 带 cookie 的简易客户端：自动保存/发送 cookie，并解析 CSRF。
 */
export class TestClient {
  private readonly cookies = new Map<string, string>();
  readonly env: TestEnv;

  constructor(env: TestEnv) {
    this.env = env;
  }

  /** 直接设置 cookie（模拟已登录） */
  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  getCookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  /** 清掉 cookie（模拟未登录 / 换浏览器） */
  clearCookies(): void {
    this.cookies.clear();
  }

  /** 清掉指定 cookie（验证缺某条 cookie 的边界） */
  clearCookie(name: string): void {
    this.cookies.delete(name);
  }

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private absorb(res: Response): void {
    const raw = res.headers.getSetCookie?.() ?? [];
    for (const line of raw) {
      const [pair] = line.split(';');
      if (pair === undefined) continue;
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers ?? {});
    const cookie = this.cookieHeader();
    if (cookie !== '') headers.set('cookie', cookie);
    const res = await this.env.app.request(path, { ...init, headers });
    this.absorb(res);
    return res;
  }

  async get(path: string): Promise<Response> {
    return this.request(path, { headers: { accept: 'text/html' } });
  }

  async post(path: string, fields: Readonly<Record<string, string>>): Promise<Response> {
    return this.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/html',
        origin: 'http://localhost',
      },
      body: formBody(fields),
    });
  }

  /** 上传文件（multipart） */
  async postFile(
    path: string,
    fields: Readonly<Record<string, string>>,
    file: { field: string; name: string; type: string; bytes: Uint8Array },
  ): Promise<Response> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append(file.field, new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
    return this.request(path, { method: 'POST', headers: { accept: 'text/html' }, body: form });
  }

  /** GET 一个页面以拿 CSRF cookie，返回 token */
  async primeCsrf(path = '/admin/login'): Promise<string> {
    this.cookies.delete(CSRF_COOKIE);
    await this.get(path);
    const token = this.cookies.get(CSRF_COOKIE);
    if (token === undefined) throw new Error(`未从 ${path} 获得 CSRF cookie`);
    return token;
  }

  /** 用真实登录流程换会话 */
  async login(username: string, password: string): Promise<Response> {
    const token = await this.primeCsrf('/admin/login');
    return this.post('/admin/login', { _csrf: token, username, password });
  }

  /** 直接把 sid 塞进 cookie（绕开登录） */
  loginAs(uid: number): string {
    const sid = createSession(this.env.db, uid, '127.0.0.1');
    this.cookies.set(SESSION_COOKIE, sid);
    return sid;
  }
}

/** 1x1 PNG（合法 magic bytes） */
export const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49,
  0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
  0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

export { ensureAdminSchema, CSRF_COOKIE, SESSION_COOKIE };
export { createSession, ensureCsrfToken };
