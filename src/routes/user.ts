/**
 * 前台用户路由：`/login`、`/logout`、`/my`。
 *
 * 与后台共用同一套会话（`sessions` 表 + `xiuno2_sid` cookie）：
 * - 登录成功 → 普通用户回 `next`（默认首页），管理员默认也回首页（后台另有入口）；
 * - 退出 → 销毁会话并回首页；
 * - `/my` 是资料页（当前登录账号的只读概览）。
 */

import type { Context, Hono } from 'hono';
import { htmlResponseOf } from '../app.js';
import type { AppDatabase } from '../db.js';
import { ipToInt, touchLogin } from '../admin/accounts.js';
import { isSecureRequest } from '../admin/env.js';
import { hashPassword, upgradeIfLegacy, validatePasswordPolicy, verifyPassword, type CredentialRow } from '../auth.js';
import { currentUser, makeRequireCsrf, readForm } from '../middleware.js';
import {
  clearSessionCookie,
  clientIp,
  createSession,
  destroySession,
  ensureCsrfToken,
  loginGate,
  recordLoginFailure,
  clearLoginFailures,
  sessionUserFromRequest,
  setSessionCookie,
  ADMIN_SESSION_COOKIE,
} from '../session.js';
import { sanitizeNextPath } from '../access.js';
import { loadHeaderLinks, loadHighlight, loadSiteInfo } from './shared.js';
import { DEFAULT_SITE_NAME, type LayoutUser } from '../views/layout.js';
import { LOGIN_FAILED_TEXT, LoginPage } from '../views/admin/login.js';
import { LOGIN_PATH } from '../middleware.js';
import { ProfilePage, type ProfileTab } from '../views/profile.js';
import { avatarUrlOf, detectImageExt, writeAvatarFile } from '../avatar.js';
import { listThreadsByUid } from '../repo.js';

/** 给视图用的用户对象（头像地址为空时视图自行回落默认头像） */
function toLayoutUser(user: { uid: number; username: string; avatar: string; isAdmin: boolean }): LayoutUser {
  return { uid: user.uid, username: user.username, avatarUrl: avatarUrlOf(user.uid, user.avatar), isAdmin: user.isAdmin };
}

/**
 * 写会话 cookie 的薄封装：Secure 只按请求协议给。
 *
 * 登录走 `/login` 的 POST，请求本身就是 HTTP/HTTPS，因此按请求判定即可。
 */
function setSession(c: Context, sid: string): void {
  setSessionCookie(c, sid, isSecureRequest(c));
}

export function registerUserRoutes(app: Hono, db: AppDatabase, dataDir: string): void {
  /* ------------------------------- 登录 ------------------------------- */

  app.get('/login', (c) => {
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const next = sanitizeNextPath(c.req.query('next'), '/');
    const user = sessionUserFromRequest(db, c);
    if (user !== undefined) return c.redirect(next, 302);
    return htmlResponseOf(c, LoginPage({ csrfToken, next, title: '登录', action: '/login' }));
  });

  app.post('/login', makeRequireCsrf(), async (c) => {
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const ip = clientIp(c);
    const next = sanitizeNextPath((await readForm(c))['next'], '/');

    const gate = loginGate(db, ip);
    if (!gate.allowed) {
      return htmlResponseOf(c, LoginPage({ csrfToken, error: LOGIN_FAILED_TEXT, next, action: '/login' }), 429);
    }

    const form = await readForm(c);
    const login = (form['username'] ?? '').trim();
    const password = form['password'] ?? '';

    const row =
      login === ''
        ? undefined
        : (db
            .prepare(
              `SELECT uid, gid, username, password_hash, legacy_salt, password_algo
                 FROM users WHERE username = ? OR email = ? LIMIT 1`,
            )
            .get(login, login.toLowerCase()) as (CredentialRow & { gid: number; username: string }) | undefined);

    if (row === undefined || !verifyPassword(password, row)) {
      recordLoginFailure(db, ip);
      return htmlResponseOf(c, LoginPage({ csrfToken, error: LOGIN_FAILED_TEXT, username: login, next, action: '/login' }), 200);
    }

    // 旧 md5 用户首登即升级为 scrypt
    upgradeIfLegacy(password, row, {
      run: (sql, params) => {
        db.prepare(sql).run(...params);
      },
    });

    clearLoginFailures(db, ip);
    const sid = createSession(db, row.uid, ip);
    setSession(c, sid);
    touchLogin(db, row.uid, ipToInt(ip));
    return c.redirect(next, 302);
  });

  /* ------------------------------- 退出 ------------------------------- */

  /** 退出用 GET（旧站也是链接形式），SameSite=Lax 下跨站 GET 不带 cookie，无法被 CSRF 利用 */
  app.get('/logout', (c) => {
    const sid = c.req.header('cookie')?.match(new RegExp(`${ADMIN_SESSION_COOKIE}=([0-9a-f]+)`))?.[1];
    if (sid !== undefined) destroySession(db, sid);
    clearSessionCookie(c, isSecureRequest(c));
    return c.redirect('/', 302);
  });

  /* ------------------------------- 用户中心 ------------------------------- */

  interface MyRow {
    uid: number;
    gid: number;
    username: string;
    email: string;
    mobile: string;
    qq: string;
    threads: number;
    posts: number;
    credits: number;
    golds: number;
    rmbs: number;
    create_date: number;
    login_date: number;
    logins: number;
    avatar: string;
  }

  const readMyRow = (uid: number): MyRow | undefined =>
    db
      .prepare(
        'SELECT uid, gid, username, email, mobile, qq, threads, posts, credits, golds, rmbs, create_date, login_date, logins, avatar FROM users WHERE uid = ?',
      )
      .get(uid) as MyRow | undefined;

  const parseTab = (raw: string | undefined): ProfileTab => {
    if (raw === 'avatar' || raw === 'password' || raw === 'threads') return raw;
    return 'profile';
  };

  // 头像上限固定 2048KB（原 `avatar.maxSize` 设置项已随「头像设置」分组一起移除；
  // 头像改为账号属性，在后台「账号管理」里逐账号上传）
  const avatarMaxKb = (): number => 2048;

  const renderMy = (
    c: Context,
    user: LayoutUser,
    tab: ProfileTab,
    notices: { readonly notice?: string | undefined; readonly error?: string | undefined } = {},
    status: 200 | 400 = 200,
  ) => {
    const row = readMyRow(user.uid);
    if (row === undefined) return c.redirect('/', 302);
    return htmlResponseOf(
      c,
      ProfilePage({
        user,
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
        site: loadSiteInfo(db),
        highlight: loadHighlight(db),
        headerLinks: loadHeaderLinks(db),
        tab,
        threads: tab === 'threads' ? listThreadsByUid(db, row.uid) : [],
        avatarMaxKb: avatarMaxKb(),
        profile: {
          uid: row.uid,
          gid: row.gid,
          username: row.username,
          email: row.email,
          mobile: row.mobile,
          qq: row.qq,
          threads: row.threads,
          posts: row.posts,
          credits: row.credits,
          golds: row.golds,
          rmbs: row.rmbs,
          createDate: row.create_date,
          loginDate: row.login_date,
          logins: row.logins,
          avatarUrl: avatarUrlOf(row.uid, row.avatar),
        },
        ...(notices.notice === undefined ? {} : { notice: notices.notice }),
        ...(notices.error === undefined ? {} : { error: notices.error }),
      }),
      status,
    );
  };

  const currentLayoutUser = (c: Context): LayoutUser | undefined => {
    const session = currentUser(c) ?? sessionUserFromRequest(db, c);
    if (session === undefined) return undefined;
    const row = readMyRow(session.uid);
    return {
      uid: session.uid,
      username: session.username,
      avatarUrl: avatarUrlOf(session.uid, row?.avatar ?? ''),
      isAdmin: session.isAdmin,
    };
  };

  app.get('/my', (c) => {
    const user = currentLayoutUser(c);
    if (user === undefined) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent('/my')}`, 302);
    const saved = c.req.query('saved');
    const notice =
      saved === 'avatar' ? '头像已更新。' : saved === 'password' ? '密码已修改。' : undefined;
    return renderMy(c, user, parseTab(c.req.query('tab')), notice === undefined ? {} : { notice });
  });

  app.post('/my/avatar', makeRequireCsrf(), async (c) => {
    const user = currentLayoutUser(c);
    if (user === undefined) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent('/my?tab=avatar')}`, 302);

    const body = await c.req.parseBody();
    const file = body['file'];
    if (!(file instanceof File)) {
      return renderMy(c, user, 'avatar', { error: '请选择要上传的图片。' }, 400);
    }
    const maxBytes = avatarMaxKb() * 1024;
    if (file.size > maxBytes) {
      return renderMy(c, user, 'avatar', { error: `图片不能超过 ${avatarMaxKb()} KB。` }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = detectImageExt(bytes);
    if (ext === null) {
      return renderMy(c, user, 'avatar', { error: '只支持 PNG / JPG / GIF / WebP 图片。' }, 400);
    }

    try {
      const savedExt = writeAvatarFile(dataDir, user.uid, bytes, ext);
      const stamp = `${Math.floor(Date.now() / 1000)}${savedExt === 'png' ? '' : `.${savedExt}`}`;
      db.prepare('UPDATE users SET avatar = ? WHERE uid = ?').run(stamp, user.uid);
    } catch {
      return renderMy(c, user, 'avatar', { error: '头像保存失败，请稍后再试。' }, 400);
    }
    return c.redirect('/my?tab=avatar&saved=avatar', 302);
  });

  app.post('/my/password', makeRequireCsrf(), async (c) => {
    const user = currentLayoutUser(c);
    if (user === undefined) return c.redirect(`${LOGIN_PATH}?next=${encodeURIComponent('/my?tab=password')}`, 302);

    const form = await readForm(c);
    const oldPassword = form['old_password'] ?? '';
    const newPassword = form['new_password'] ?? '';
    const repeat = form['new_password2'] ?? '';

    const row = db
      .prepare('SELECT uid, password_hash, legacy_salt, password_algo FROM users WHERE uid = ?')
      .get(user.uid) as CredentialRow | undefined;
    if (row === undefined || !verifyPassword(oldPassword, row)) {
      return renderMy(c, user, 'password', { error: '当前密码不正确。' }, 400);
    }
    if (newPassword !== repeat) {
      return renderMy(c, user, 'password', { error: '两次输入的新密码不一致。' }, 400);
    }
    const policy = validatePasswordPolicy(newPassword);
    if (!policy.ok) {
      return renderMy(c, user, 'password', { error: policy.error }, 400);
    }

    db.prepare("UPDATE users SET password_hash = ?, password_algo = 'scrypt', legacy_salt = NULL WHERE uid = ?").run(
      hashPassword(newPassword),
      user.uid,
    );
    return c.redirect('/my?tab=password&saved=password', 302);
  });
}

export { DEFAULT_SITE_NAME };
