/**
 * 后台路由：`/admin/*`。
 *
 * 铁律（TASK-XIUNO2-004 C 节）：
 * - 所有写操作 **POST** 且必须过 CSRF（cookie ↔ 表单字段 double-submit）；
 * - GET 一律只读；
 * - `/admin/setup` 只在无管理员时可用，之后恒 409；
 * - 除 setup/login 外全部要求管理员会话（见 `requireAdmin`）。
 *
 * 注册顺序：setup/login/logout → `use('/admin/*', requireAdmin)` → 页面与写接口。
 * Hono 按注册顺序匹配中间件，因此顺序即权限边界。
 */

import { getCookie } from 'hono/cookie';
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { join } from 'node:path';
import type { AppDatabase } from '../db.js';
import {
  countAdmins,
  createFirstAdmin,
  deleteAccount,
  destroySessionsOfUser,
  getAccount,
  hasAdmin,
  isValidEmail,
  ipToInt,
  listAccounts,
  parseRole,
  touchLogin,
  updateAccount,
} from '../admin/accounts.js';
import { isSecureRequest } from '../admin/env.js';
import {
  countLinksByGroup,
  deleteLink,
  getLink,
  isLinkSlot,
  listLinkGroups,
  listLinks,
  saveIconUpload,
  saveLink,
  saveLinkGroup,
  ICON_MAX_BYTES,
} from '../admin/links.js';
import { SESSION_COOKIE, ensureAdminSchema } from '../admin/schema.js';
import {
  hashPassword,
  upgradeIfLegacy,
  validatePasswordPolicy,
  validateUsername,
  verifyPassword,
  type CredentialRow,
} from '../auth.js';
import { currentUser, makeRequireAdmin, makeRequireCsrf, readForm } from '../middleware.js';
import {
  applyThreadMod,
  applyThreadModBatch,
  countModStats,
  HLIGHT_PRESETS,
  listModThreads,
  normalizeHlightColor,
  parseBold,
  parseDigest,
  parseModFilter,
  parseTop,
  type TopValue,
} from '../admin/thread-mods.js';
import { sanitizeNextPath } from '../access.js';
import { SETTING_DEFS, loadSettings, saveSettings, seedDefaultSettings, settingsByGroup } from '../settings.js';
import {
  clientIp,
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  destroySession,
  ensureCsrfToken,
  loginGate,
  recordLoginFailure,
  recentLogins,
  sessionUserFromRequest,
  setSessionCookie,
  verifyCsrf,
} from '../session.js';
import { avatarUrlOf, detectImageExt, writeAvatarFile } from '../avatar.js';
import { deleteForum, listForumsAdmin, saveForum } from '../admin/forums.js';
import { deleteTag, listTagsByForum, parsePendingTags, saveTagForForum } from '../tags.js';
import {
  deleteFriendLink,
  getFriendLink,
  listFriendLinksAdmin,
  saveFriendLink,
} from '../admin/friendlinks.js';
import { deleteCarousel, listAllCarousels, readCarouselInterval, saveCarousel } from '../carousel.js';
import {
  deleteBanner,
  listAllBanners,
  listForumBannersByFid,
  saveBanner,
} from '../banner.js';
import { saveSiteImage } from '../admin/uploads.js';
import { DashboardPage, type CountRow } from '../views/admin/dashboard.js';
import { LOGIN_FAILED_TEXT, LoginPage } from '../views/admin/login.js';
import { LinksPage, type LinkFormValues, type LinksSlot } from '../views/admin/links.js';
import { SettingsPage } from '../views/admin/settings.js';
import { AccountsPage } from '../views/admin/accounts.js';
import { ForumsPage, type ForumFormValues, type TagFormValues } from '../views/admin/forums.js';
import { CarouselsPage, type BannerFormValues, type CarouselFormValues } from '../views/admin/carousels.js';
import { SetupClosedPage, SetupPage } from '../views/admin/setup.js';
import { ThreadModsPage } from '../views/admin/threads.js';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** 概览页统计的表（表名只来自本白名单，拼进 SQL 安全） */
const COUNT_TABLES: ReadonlyArray<{ table: string; label: string }> = [
  { table: 'forums', label: '版块 forums' },
  { table: 'threads', label: '主题 threads' },
  { table: 'posts', label: '帖子 posts' },
  { table: 'users', label: '用户 users' },
  { table: 'attaches', label: '附件 attaches' },
  { table: 'tags', label: '标签 tags' },
  { table: 'friendlinks', label: '友链 friendlinks' },
  { table: 'links', label: '链接 links' },
  { table: 'link_groups', label: '链接分区 link_groups' },
  { table: 'settings', label: '设置 settings' },
];

function countRows(db: AppDatabase): CountRow[] {
  return COUNT_TABLES.map((entry) => {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${entry.table}`).get() as { n: number } | undefined;
    return { label: entry.label, count: row?.n ?? 0 };
  });
}

/** slot 查询参数：只认 header / home_panel，默认 header */
function slotFromContext(c: Context): 'header' | 'home_panel' {
  const raw = c.req.query('slot');
  return raw === 'home_panel' || raw === 'header' ? raw : 'header';
}

function intParam(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return undefined;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) ? value : undefined;
}

function intOr(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : fallback;
}

/**
 * 渲染后台页面。
 *
 * 必须走 `c.html()`：它会合并 `setCookie()` 暂存在上下文里的 `set-cookie` 头。
 * 直接用 `new Response()` 会把 cookie 丢掉，导致 CSRF / 会话失效（实测踩过）。
 */
function page(c: Context, content: unknown, status: ContentfulStatusCode = 200): Response {
  return c.html(typeof content === 'string' ? content : String(content), status);
}

/** 上传请求体积上限：2MB 文件 + multipart 头开销 */
const UPLOAD_BODY_LIMIT = ICON_MAX_BYTES + 64 * 1024;

export function registerAdminRoutes(
  app: Hono,
  options: { db: AppDatabase; dataDir: string; mediaDir?: string },
): void {
  const { db, dataDir } = options;
  // 站点运营图（图标墙 / 轮播 / 横幅 / 站点图 / 版块图）统一落 mediaDir，对外 URL 前缀 /media/
  const mediaDir = options.mediaDir ?? join(dataDir, 'media');
  ensureAdminSchema(db);

  /* ---------------------------- 初始化 ---------------------------- */

  app.get('/admin/setup', (c) => {
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    if (hasAdmin(db)) return page(c, SetupClosedPage({ csrfToken }), 409);
    return page(c, SetupPage({ csrfToken }));
  });

  app.post('/admin/setup', makeRequireCsrf(), async (c) => {
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    if (hasAdmin(db)) return page(c, SetupClosedPage({ csrfToken }), 409);

    const form = await readForm(c);
    const username = (form['username'] ?? '').trim();
    const email = (form['email'] ?? '').trim();
    const password = form['password'] ?? '';

    if (password !== (form['password2'] ?? '')) {
      return page(c, SetupPage({ csrfToken, error: '两次输入的密码不一致', username, email }), 400);
    }

    const result = createFirstAdmin(db, { username, email, password });
    if (!result.ok) {
      return page(c, SetupPage({ csrfToken, error: result.error, username, email }), result.status);
    }

    // 建号即登录，省一次手动登录
    const ip = clientIp(c);
    const sid = createSession(db, result.uid, ip);
    setSessionCookie(c, sid, isSecureRequest(c));
    touchLogin(db, result.uid, ipToInt(ip));
    return c.redirect('/admin', 302);
  });

  /* ----------------------------- 登录 ----------------------------- */

  app.get('/admin/login', (c) => {
    // 空库（还没有任何管理员）时直接进初始化页，避免用户去找默认口令
    if (!hasAdmin(db)) return c.redirect('/admin/setup', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    // 回跳地址只认站内相对路径，非法值一律回落 /admin
    const next = sanitizeNextPath(c.req.query('next'));
    const user = sessionUserFromRequest(db, c);
    if (user !== undefined && user.isAdmin) return c.redirect(next, 302);
    return page(c, LoginPage({ csrfToken, next }));
  });

  app.post('/admin/login', makeRequireCsrf(), async (c) => {
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const ip = clientIp(c);

    // 限速：同 IP 10 分钟窗口内失败 5 次即锁定；锁定与失败共用统一文案，不暴露是否存在
    const gate = loginGate(db, ip);
    if (!gate.allowed) {
      return page(c, LoginPage({ csrfToken, error: LOGIN_FAILED_TEXT }), 429);
    }

    const form = await readForm(c);
    const login = (form['username'] ?? '').trim();
    const password = form['password'] ?? '';
    // 回跳地址：只允许站内以单个 / 开头的相对路径，其余回落 /admin
    const next = sanitizeNextPath(form['next']);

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
      // 统一文案 + 200：不区分「用户不存在」与「密码错误」
      return page(c, LoginPage({ csrfToken, error: LOGIN_FAILED_TEXT, username: login, next }), 200);
    }

    // 旧 md5 用户首登即升级为 scrypt
    upgradeIfLegacy(password, row, {
      run: (sql, params) => {
        db.prepare(sql).run(...params);
      },
    });

    clearLoginFailures(db, ip);
    const sid = createSession(db, row.uid, ip);
    setSessionCookie(c, sid, isSecureRequest(c));
    touchLogin(db, row.uid, ipToInt(ip));
    return c.redirect(next, 302);
  });

  /* ---------------------------- 鉴权门 ---------------------------- */

  app.use('/admin/*', makeRequireAdmin(db));

  app.post('/admin/logout', makeRequireCsrf(), (c) => {
    const sid = getCookie(c, SESSION_COOKIE);
    if (sid !== undefined && sid !== '') destroySession(db, sid);
    clearSessionCookie(c, isSecureRequest(c));
    return c.redirect('/admin/login', 302);
  });

  /* ----------------------------- 概览 ----------------------------- */

  app.get('/admin', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));

    const versionRow = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('version') as
      | { value?: string }
      | undefined;
    const parsedVersion = versionRow?.value === undefined ? Number.NaN : Number(versionRow.value);
    const schemaVersion = Number.isFinite(parsedVersion) ? parsedVersion : null;

    // 只统计「注册表里存在但库里还没有行」的槽位，未注册的历史键不算
    const storedRows = db.prepare('SELECT key FROM settings').all() as { key: string }[];
    const storedKeys = new Set(storedRows.map((row) => row.key));
    const pendingSettings = SETTING_DEFS.filter((def) => !storedKeys.has(def.key)).length;

    return page(c, 
      DashboardPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        counts: countRows(db),
        health: { ok: schemaVersion !== null, schemaVersion, uptime: Math.max(0, Math.floor(process.uptime())) },
        recentLogins: recentLogins(db, 5),
        pendingSettings,
        modStats: countModStats(db),
      }),
    );
  });

  /* ---------------------------- 设置中心 ---------------------------- */

  app.get('/admin/settings', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    // PR-006：首次进入即把全部槽位落库（不覆盖已有值）
    seedDefaultSettings(db);

    const values = new Map(loadSettings(db).map((view) => [view.key, view]));
    const groupList = settingsByGroup();
    const tabRaw = c.req.query('tab');
    const activeTab = groupList.some((entry) => entry.group.id === tabRaw) ? (tabRaw as string) : (groupList[0]?.group.id ?? 'site');
    const savedRaw = c.req.query('saved');
    const savedCount = intParam(savedRaw);
    const notice = savedCount === undefined ? undefined : `已保存 ${savedCount} 项设置。`;

    return page(c, 
      SettingsPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        groups: groupList,
        values,
        activeTab,
        ...(notice === undefined ? {} : { notice }),
      }),
    );
  });

  app.post('/admin/settings', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);

    const payload: Record<string, string> = {};
    for (const [key, value] of Object.entries(form)) {
      if (key === '_csrf' || key === 'tab') continue;
      payload[key] = value;
    }
    // 单分组表单：只给当前分组补 boolean 默认值，避免把别的分组的开关覆盖成 0
    const groups = settingsByGroup();
    const tabRaw = form['tab'];
    const active = groups.find((entry) => entry.group.id === tabRaw) ?? groups.find((entry) => entry.defs.some((def) => def.key in payload));
    const scoped = active === undefined ? groups : [active];
    for (const entry of scoped) {
      for (const def of entry.defs) {
        if (def.type === 'boolean' && payload[def.key] === undefined) payload[def.key] = '0';
      }
    }

    const result = saveSettings(db, payload);
    if (result.errors.length > 0) {
      const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
      return page(c, 
        SettingsPage({
          csrfToken,
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          groups,
          values: new Map(loadSettings(db).map((view) => [view.key, view])),
          activeTab: active?.group.id ?? groups[0]?.group.id ?? 'site',
          error: result.errors.join('；'),
        }),
        400,
      );
    }
    return c.redirect(`/admin/settings?saved=${result.saved.length}`, 302);
  });

  /* ---------------------------- 账号管理 ---------------------------- */

  app.get('/admin/accounts', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const editId = intParam(c.req.query('edit'));
    const editing = editId === undefined ? undefined : getAccount(db, editId);
    const modalOpen = editing !== undefined || c.req.query('new') === '1';
    const saved = c.req.query('saved');
    const notice =
      saved === 'created'
        ? '账号已创建。'
        : saved === 'updated'
          ? '账号已保存。'
          : saved === 'deleted'
            ? '账号已删除。'
            : saved === 'avatar'
              ? '头像已更新。'
              : undefined;
    const avatarError = c.req.query('avatar_error') === '1' ? '头像上传失败，请重新选择图片。' : undefined;

    return page(c,
      AccountsPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        accounts: listAccounts(db),
        selfUid: user.uid,
        modalOpen,
        ...(editing === undefined ? {} : { editing }),
        ...(notice === undefined ? {} : { notice }),
        ...(avatarError === undefined ? {} : { error: avatarError }),
      }),
      200,
    );
  });

  app.post('/admin/accounts', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);

    const username = (form['username'] ?? '').trim();
    const email = (form['email'] ?? '').trim().toLowerCase();
    const mobile = (form['mobile'] ?? '').trim();
    const password = form['password'] ?? '';
    const password2 = form['password2'] ?? '';
    const isAdmin = parseRole(form['role']);

    const failForm = { username, email, mobile, isAdmin };
    const renderError = (error: string, status: ContentfulStatusCode = 400): Response =>
      page(c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          modalOpen: true,
          form: failForm,
          error,
        }),
        status,
      );

    if (password === '' || password2 === '') return renderError('新建账号必须设置密码');
    if (password !== password2) return renderError('两次输入的密码不一致');
    const nameCheck = validateUsername(username);
    if (!nameCheck.ok) return renderError(nameCheck.error);
    if (!isValidEmail(email)) return renderError('请填写有效的邮箱地址');
    if (mobile !== '' && !/^[0-9+\-\s()]{3,32}$/.test(mobile)) return renderError('手机号格式不正确');
    const pwCheck = validatePasswordPolicy(password);
    if (!pwCheck.ok) return renderError(pwCheck.error);

    const taken = db
      .prepare('SELECT uid FROM users WHERE username = ? OR email = ? LIMIT 1')
      .get(username, email) as { uid: number } | undefined;
    if (taken !== undefined) return renderError('用户名或邮箱已被占用', 409);

    const now = Math.floor(Date.now() / 1000);
    try {
      db.prepare(
        `INSERT INTO users (gid, email, username, password_hash, legacy_salt, password_algo, mobile, create_date, create_ip)
         VALUES (?, ?, ?, ?, NULL, 'scrypt', ?, ?, ?)`,
      ).run(isAdmin ? 1 : 0, email, username, hashPassword(password), mobile, now, ipToInt(clientIp(c)));
    } catch {
      return renderError('创建失败，请检查输入后重试');
    }
    return c.redirect('/admin/accounts?saved=created', 302);
  });

  app.post('/admin/accounts/:uid', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const uid = intParam(c.req.param('uid'));
    if (uid === undefined) return c.redirect('/admin/accounts', 302);

    const form = await readForm(c);
    const result = updateAccount(db, uid, {
      username: form['username'] ?? '',
      email: form['email'] ?? '',
      mobile: form['mobile'] ?? '',
      isAdmin: parseRole(form['role']),
      password: form['password'] ?? '',
      password2: form['password2'] ?? '',
    });
    if (!result.ok) {
      const editing = getAccount(db, uid);
      return page(c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          modalOpen: true,
          ...(editing === undefined ? {} : { editing }),
          form: {
            username: (form['username'] ?? '').trim(),
            email: (form['email'] ?? '').trim(),
            mobile: (form['mobile'] ?? '').trim(),
            isAdmin: parseRole(form['role']),
          },
          error: result.error,
        }),
        400,
      );
    }
    // 改人（改用户名/改角色）后自己的侧栏用户名要跟着变，故统一回列表
    return c.redirect('/admin/accounts?saved=updated', 302);
  });

  app.post('/admin/accounts/:uid/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const uid = intParam(c.req.param('uid'));
    if (uid === undefined) return c.redirect('/admin/accounts', 302);

    const result = deleteAccount(db, uid, { selfUid: user.uid });
    if (!result.ok) {
      return page(c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          error: result.error,
        }),
        400,
      );
    }
    return c.redirect('/admin/accounts?saved=deleted', 302);
  });

  /* --------------------- 账号头像（与账号绑定，不再放设置中心） --------------------- */

  app.post('/admin/accounts/:uid/avatar', async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const uid = intParam(c.req.param('uid'));
    if (uid === undefined) return c.redirect('/admin/accounts', 302);

    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return c.redirect(`/admin/accounts?edit=${uid}&avatar_error=1`, 302);
    }
    const token = form.get('_csrf');
    if (typeof token !== 'string' || token === '' || !verifyCsrf(c, token)) {
      const targetForError = getAccount(db, uid);
      return page(
        c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          modalOpen: true,
          ...(targetForError === undefined ? {} : { editing: targetForError }),
          error: 'CSRF 校验失败，请刷新页面后重试。',
        }),
        403,
      );
    }

    const target = listAccounts(db).find((row) => row.uid === uid);
    if (target === undefined) return c.redirect('/admin/accounts', 302);

    const file = form.get('avatar');
    if (file === null || typeof file === 'string') {
      return c.redirect(`/admin/accounts?edit=${uid}&avatar_error=1`, 302);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > 2 * 1024 * 1024) {
      return page(
        c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          modalOpen: true,
          editing: target,
          error: '头像不能超过 2MB。',
        }),
        400,
      );
    }

    const ext = detectImageExt(bytes);
    if (ext === null) {
      return page(
        c,
        AccountsPage({
          csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          accounts: listAccounts(db),
          selfUid: user.uid,
          modalOpen: true,
          editing: target,
          error: '头像只支持 PNG / JPG / GIF / WebP 图片。',
        }),
        400,
      );
    }

    const savedExt = writeAvatarFile(dataDir, uid, bytes, ext);
    const stamp = String(Math.floor(Date.now() / 1000));
    db.prepare('UPDATE users SET avatar = ? WHERE uid = ?').run(`${stamp}.${savedExt}`, uid);
    return c.redirect(`/admin/accounts?edit=${uid}&saved=avatar`, 302);
  });

  app.post('/admin/accounts/:uid/avatar/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const uid = intParam(c.req.param('uid'));
    if (uid === undefined) return c.redirect('/admin/accounts', 302);
    db.prepare("UPDATE users SET avatar = '' WHERE uid = ?").run(uid);
    return c.redirect(`/admin/accounts?edit=${uid}&saved=avatar`, 302);
  });

  /* ---------------------------- 主题运营（v1.0.20） ---------------------------- */

  /** 列表页渲染（GET 与校验失败回填共用） */
  function renderModsPage(
    c: Context,
    options: { filter?: string | undefined; pageNo?: string | undefined; notice?: string | undefined; error?: string | undefined } = {},
  ): Response {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const filter = parseModFilter(options.filter);
    const pageNo = intParam(options.pageNo) ?? 1;
    return page(
      c,
      ThreadModsPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        page: listModThreads(db, filter, pageNo),
        filter,
        moddedOptions: [],
        hlightOptions: HLIGHT_PRESETS,
        ...(options.notice === undefined ? {} : { notice: options.notice }),
        ...(options.error === undefined ? {} : { error: options.error }),
      }),
    );
  }

  app.get('/admin/threads/mods', (c) => {
    const saved = c.req.query('saved');
    return renderModsPage(c, {
      filter: c.req.query('filter'),
      pageNo: c.req.query('page'),
      ...(saved === undefined ? {} : { notice: '已保存，前台刷新即可看到效果。' }),
    });
  });

  /** 单条：精华 / 置顶 / 高亮一起写（弹窗提交三个字段都在） */
  app.post('/admin/threads/mods', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const tid = intParam(form['tid']);
    if (tid === undefined) return c.text('tid 非法', 400);

    const digest = parseDigest(form['digest'] ?? '0');
    const top = parseTop(form['top'] ?? '0');
    if (digest === undefined || top === undefined) {
      return renderModsPage(c, {
        filter: c.req.query('filter'),
        pageNo: c.req.query('page'),
        error: '精华等级只能是 0–3，置顶只能是 0 / 1 / 3',
      });
    }

    const result = applyThreadMod(db, tid, {
      digest,
      top,
      hlight: form['hlight'] ?? '',
      hlightBold: parseBold(form['hlight_bold']),
    });
    if (!result.ok) {
      return renderModsPage(c, {
        filter: c.req.query('filter'),
        pageNo: c.req.query('page'),
        error: `保存失败：${result.error}`,
      });
    }
    const back = `/admin/threads/mods?saved=1&filter=${parseModFilter(c.req.query('filter'))}&page=${intParam(c.req.query('page')) ?? 1}`;
    return c.redirect(back, 302);
  });

  /** 批量：只写「填了值」的项，其余保持原值（空 = 不修改） */
  app.post('/admin/threads/mods/batch', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);

    // `readForm` 已读走请求体且只保留同名多值的最后一条；勾选框会提交多个 `tids`，
    // 中间件已把原始文本缓存到 `c.set('formRaw', ...)`，这里用它取出全部勾选值。
    const rawForm = c.get('formRaw') ?? '';
    const tids = [
      ...new Set(
        new URLSearchParams(rawForm)
          .getAll('tids')
          .map((raw) => Number(raw.trim()))
          .filter((value) => Number.isSafeInteger(value) && value > 0),
      ),
    ];

    const patch: { digest?: number; top?: TopValue; hlight?: string; hlightBold?: boolean } = {};
    const digestRaw = (form['digest'] ?? '').trim();
    if (digestRaw !== '') {
      const digest = parseDigest(digestRaw);
      if (digest === undefined) return renderModsPage(c, { error: '精华等级非法' });
      patch.digest = digest;
    }
    const topRaw = (form['top'] ?? '').trim();
    if (topRaw !== '') {
      const top = parseTop(topRaw);
      if (top === undefined) return renderModsPage(c, { error: '置顶取值非法' });
      patch.top = top;
    }
    const hlightRaw = form['hlight'];
    if (hlightRaw !== undefined && hlightRaw.trim() !== '') {
      const color = normalizeHlightColor(hlightRaw);
      if (color === null) return renderModsPage(c, { error: '标题颜色只能是 #RGB 或 #RRGGBB' });
      patch.hlight = color;
    }
    const boldRaw = form['hlight_bold'];
    if (boldRaw !== undefined && boldRaw.trim() !== '') {
      const bold = parseBold(boldRaw);
      if (bold === undefined) return renderModsPage(c, { error: '加粗取值非法' });
      patch.hlightBold = bold;
    }
    if (
      patch.digest === undefined &&
      patch.top === undefined &&
      patch.hlight === undefined &&
      patch.hlightBold === undefined
    ) {
      return renderModsPage(c, { error: '没有选择要修改的项（精华 / 置顶 / 标题颜色 / 加粗至少填一项）' });
    }

    const result = applyThreadModBatch(db, tids, patch);
    if (!result.ok) {
      return renderModsPage(c, {
        error: `批量修改失败：${result.error ?? '未知原因'}（成功 ${result.applied} 条，失败 ${result.failed} 条）`,
      });
    }
    return c.redirect(`/admin/threads/mods?saved=1&modified=${result.applied}`, 302);
  });

  /* ---------------------------- 版块管理 ---------------------------- */

  app.get('/admin/forums', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const forums = listForumsAdmin(db);
    const editId = intParam(c.req.query('edit'));
    const editing = editId === undefined ? undefined : forums.find((row) => row.fid === editId);
    const saved = c.req.query('saved');
    const creating = c.req.query('new') === '1';

    return page(c,
      ForumsPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        forums,
        modalOpen: creating || editing !== undefined,
        ...(editing === undefined ? {} : { editing, editingTags: listTagsByForum(db, editing.fid) }),
        ...(saved === undefined ? {} : { notice: forumNotice(saved, c.req.query('tag_failed')) }),
      }),
    );
  });

  /** 版块保存失败时回填表单（弹窗保持打开） */
  /** 版块页保存提示：基础「已保存」，附带待保存标签跳过条数 */
  function forumNotice(saved: string, tagFailed: string | undefined): string {
    if (saved !== '1' || tagFailed === undefined) return '已保存。';
    const n = Number(tagFailed);
    if (!Number.isFinite(n) || n <= 0) return '已保存。';
    return `已保存。有 ${n} 个标签未能添加（可能重名或名称过长），请在版块标签里重试。`;
  }

  function forumFormError(c: Context, fid: number | undefined, message: string, values: ForumFormValues): Response {
    const user = currentUser(c);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const forums = listForumsAdmin(db);
    const editing = fid === undefined ? undefined : forums.find((row) => row.fid === fid);
    return page(
      c,
      ForumsPage({
        csrfToken,
        username: user?.username ?? '',
        ...(user === undefined ? {} : { avatarUrl: avatarUrlOf(user.uid, user.avatar) }),
        forums,
        modalOpen: true,
        ...(editing === undefined ? {} : { editing, editingTags: listTagsByForum(db, editing.fid) }),
        formValues: values,
        error: message,
      }),
      400,
    );
  }

  app.post('/admin/forums', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const editId = intParam(form['fid']);
    const values: ForumFormValues = {
      fid: editId === undefined ? '' : String(editId),
      name: (form['name'] ?? '').trim(),
      brief: (form['brief'] ?? '').trim(),
      announcement: (form['announcement'] ?? '').trim(),
      orderby: String(intOr(form['orderby'], 0)),
      visible: form['visible'] === '1',
      icon: (form['icon'] ?? '').trim(),
    };
    const result = saveForum(db, {
      ...(editId === undefined ? {} : { fid: editId }),
      name: values.name,
      brief: values.brief,
      announcement: values.announcement,
      orderby: intOr(values.orderby, 0),
      visible: values.visible,
      icon: values.icon,
    });
    if (!result.ok) return forumFormError(c, editId, result.error, values);

    // 新增版块时先在弹窗里加好的标签（pending_tags JSON），版块保存成功后归属到该版块
    if (editId === undefined) {
      const pendingRaw = form['pending_tags'] ?? '';
      if (pendingRaw !== '') {
        const items = parsePendingTags(pendingRaw);
        let failed = 0;
        for (const item of items) {
          // 单条失败不拖累整批：跳过并计数，重定向里回显
          if (!saveTagForForum(db, result.fid, item).ok) failed += 1;
        }
        if (failed > 0) return c.redirect(`/admin/forums?saved=1&tag_failed=${failed}`, 302);
      }
      return c.redirect(`/admin/forums?saved=1&edit=${result.fid}#tags`, 302);
    }
    return c.redirect('/admin/forums?saved=1', 302);
  });

  app.post('/admin/forums/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const fid = intParam(form['fid']);
    if (fid === undefined) return c.text('fid 非法', 400);
    const result = deleteForum(db, fid);
    if (!result.ok) {
      const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
      return page(
        c,
        ForumsPage({
          csrfToken,
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          forums: listForumsAdmin(db),
          modalOpen: false,
          error: result.error,
        }),
        400,
      );
    }
    return c.redirect('/admin/forums?saved=1', 302);
  });

  /* ------------------------- 版块标签（各版块互不相通） ------------------------- */

  /** 标签保存失败：回到编辑弹窗并回填标签表单 */
  function tagFormError(c: Context, fid: number, message: string, values: TagFormValues): Response {
    const user = currentUser(c);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const forums = listForumsAdmin(db);
    const editing = forums.find((row) => row.fid === fid);
    return page(
      c,
      ForumsPage({
        csrfToken,
        username: user?.username ?? '',
        ...(user === undefined ? {} : { avatarUrl: avatarUrlOf(user.uid, user.avatar) }),
        forums,
        modalOpen: true,
        ...(editing === undefined ? {} : { editing }),
        editingTags: listTagsByForum(db, fid),
        tagFormValues: values,
        tagError: message,
      }),
      400,
    );
  }

  app.get('/admin/forums/tags', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.json({ ok: false, error: '请先登录' }, 401);
    const fid = intParam(c.req.query('fid'));
    if (fid === undefined) return c.json({ ok: false, error: 'fid 非法' }, 400);
    const tags = listTagsByForum(db, fid);
    return c.json(
      {
        ok: true,
        tags: tags.map((tag) => ({
          tagid: tag.tagid,
          name: tag.name,
          rank: tag.rank,
          style: tag.style,
          visible: tag.visible,
        })),
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      },
      200,
    );
  });

  app.post('/admin/forums/tags', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const fid = intParam(form['fid']);
    if (fid === undefined) return c.text('fid 非法', 400);
    const tagidRaw = form['tagid'];
    const tagid = tagidRaw === undefined || tagidRaw === '' ? undefined : intParam(tagidRaw);
    if (tagidRaw !== undefined && tagidRaw !== '' && tagid === undefined) return c.text('tagid 非法', 400);
    const values: TagFormValues = {
      tagid: tagid === undefined ? '' : String(tagid),
      name: (form['name'] ?? '').trim(),
      rank: String(intOr(form['rank'], 0)),
      style: (form['style'] ?? '').trim(),
      visible: form['visible'] === '1',
    };
    const result = saveTagForForum(db, fid, {
      ...(tagid === undefined ? {} : { tagid }),
      name: values.name,
      rank: intOr(values.rank, 0),
      style: values.style,
      visible: values.visible,
    });
    if (!result.ok) return tagFormError(c, fid, result.error, values);
    return c.redirect(`/admin/forums?saved=1&edit=${fid}#tags`, 302);
  });

  app.post('/admin/forums/tags/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const fid = intParam(form['fid']);
    const tagid = intParam(form['tagid']);
    if (fid === undefined || tagid === undefined) return c.text('参数非法', 400);
    const tag = db.prepare('SELECT tagid, fid FROM tags WHERE tagid = ?').get(tagid) as
      | { tagid: number; fid: number }
      | undefined;
    // 只允许删除本版块的标签（防跨版块误删；fid=0 的存量未归属标签由版块编辑弹窗接管）
    if (tag === undefined || (tag.fid !== fid && tag.fid !== 0)) return c.text('标签不存在或不属于该版块', 404);
    deleteTag(db, tagid);
    return c.redirect(`/admin/forums?saved=1&edit=${fid}#tags`, 302);
  });

  /* ---------------------------- 首页轮播图 + 横幅 ---------------------------- */

  app.get('/admin/carousels', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const items = listAllCarousels(db);
    const editId = intParam(c.req.query('edit'));
    const editing = editId === undefined ? undefined : items.find((row) => row.id === editId);
    const saved = c.req.query('saved');
    const creating = c.req.query('new') === '1';
    // 横幅弹窗：?banner=home | ?banner=forum&fid=N | ?banner_edit=<id>
    const bannerQuery = c.req.query('banner');
    const bannerEditId = intParam(c.req.query('banner_edit'));
    const bannerEditing = bannerEditId === undefined ? undefined : listAllBanners(db).find((row) => row.id === bannerEditId);

    return page(c,
      CarouselsPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        items,
        forums: listForumsAdmin(db),
        homeBanners: listAllBanners(db, 'home'),
        forumBanners: listForumBannersByFid(db),
        carouselModalOpen: creating || editing !== undefined,
        carouselInterval: readCarouselInterval(db),
        ...(editing === undefined ? {} : { editing }),
        ...(bannerQuery === undefined ? {} : { bannerOpen: bannerQuery }),
        ...(bannerEditing === undefined ? {} : { bannerEditing }),
        ...(saved === undefined ? {} : { notice: forumNotice(saved, c.req.query('tag_failed')) }),
      }),
    );
  });

  function carouselFormError(c: Context, id: number | undefined, message: string, values: CarouselFormValues): Response {
    const user = currentUser(c);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const items = listAllCarousels(db);
    const editing = id === undefined ? undefined : items.find((row) => row.id === id);
    return page(
      c,
      CarouselsPage({
        csrfToken,
        username: user?.username ?? '',
        ...(user === undefined ? {} : { avatarUrl: avatarUrlOf(user.uid, user.avatar) }),
        items,
        forums: listForumsAdmin(db),
        homeBanners: listAllBanners(db, 'home'),
        forumBanners: listForumBannersByFid(db),
        carouselModalOpen: true,
        ...(editing === undefined ? {} : { editing }),
        formValues: values,
        error: message,
      }),
      400,
    );
  }

  app.post('/admin/carousels', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const editId = intParam(form['id']);
    const values: CarouselFormValues = {
      id: editId === undefined ? '' : String(editId),
      title: (form['title'] ?? '').trim(),
      image: (form['image'] ?? '').trim(),
      url: (form['url'] ?? '').trim(),
      sort: String(intOr(form['sort'], 0)),
      visible: form['visible'] === '1',
    };
    const result = saveCarousel(db, {
      ...(editId === undefined ? {} : { id: editId }),
      title: values.title,
      image: values.image,
      url: values.url,
      sort: intOr(values.sort, 0),
      visible: values.visible,
    });
    if (!result.ok) return carouselFormError(c, editId, result.error, values);
    return c.redirect('/admin/carousels?saved=1', 302);
  });

  app.post('/admin/carousels/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const id = intParam(form['id']);
    if (id === undefined) return c.text('id 非法', 400);
    deleteCarousel(db, id);
    return c.redirect('/admin/carousels?saved=1', 302);
  });

  /** 横幅保存失败：回到弹窗并回填 */
  function bannerFormError(c: Context, message: string, values: BannerFormValues, editingId?: number): Response {
    const user = currentUser(c);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const items = listAllCarousels(db);
    const bannerEditing = editingId === undefined ? undefined : listAllBanners(db).find((row) => row.id === editingId);
    return page(
      c,
      CarouselsPage({
        csrfToken,
        username: user?.username ?? '',
        ...(user === undefined ? {} : { avatarUrl: avatarUrlOf(user.uid, user.avatar) }),
        items,
        forums: listForumsAdmin(db),
        homeBanners: listAllBanners(db, 'home'),
        forumBanners: listForumBannersByFid(db),
        carouselModalOpen: false,
        ...(bannerEditing === undefined ? { bannerOpen: values.kind } : { bannerEditing }),
        bannerFormValues: values,
        error: message,
      }),
      400,
    );
  }

  app.post('/admin/banners', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const editId = intParam(form['id']);
    const values: BannerFormValues = {
      id: editId === undefined ? '' : String(editId),
      kind: form['kind'] === 'forum' ? 'forum' : 'home',
      fid: String(intOr(form['fid'], 0)),
      title: (form['title'] ?? '').trim(),
      image: (form['image'] ?? '').trim(),
      url: (form['url'] ?? '').trim(),
      height: String(intOr(form['height'], 0)),
      sort: String(intOr(form['sort'], 0)),
      visible: form['visible'] === '1',
    };
    const result = saveBanner(db, {
      ...(editId === undefined ? {} : { id: editId }),
      kind: values.kind,
      fid: intOr(values.fid, 0),
      title: values.title,
      image: values.image,
      url: values.url,
      height: intOr(values.height, 0),
      sort: intOr(values.sort, 0),
      visible: values.visible,
    });
    if (!result.ok) return bannerFormError(c, result.error, values, editId);
    return c.redirect('/admin/carousels?saved=1', 302);
  });

  app.post('/admin/banners/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const id = intParam(form['id']);
    if (id === undefined) return c.text('id 非法', 400);
    deleteBanner(db, id);
    return c.redirect('/admin/carousels?saved=1', 302);
  });

  /* --------------------- 后台图片上传（横幅 / 轮播） --------------------- */

  app.post(
    '/admin/upload/image',
    bodyLimit({
      maxSize: 5 * 1024 * 1024 + 128 * 1024,
      onError: (c) => c.json({ ok: false, error: '图片不能超过 5MB' }, 413),
    }),
    async (c) => {
      const user = currentUser(c);
      if (user === undefined) return c.json({ ok: false, error: '请先登录' }, 401);

      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        return c.json({ ok: false, error: '请求格式错误' }, 400);
      }
      const token = form.get('_csrf');
      if (typeof token !== 'string' || token === '' || !verifyCsrf(c, token)) {
        return c.json({ ok: false, error: 'CSRF 校验失败，请刷新页面后重试。' }, 403);
      }
      const file = form.get('file');
      if (file === null || typeof file === 'string') return c.json({ ok: false, error: '没有收到文件' }, 400);

      const kindRaw = form.get('kind');
      const kind =
        kindRaw === 'carousel' ? 'carousel' : kindRaw === 'site' ? 'site' : kindRaw === 'forum' ? 'forum' : 'banner';
      const saved = saveSiteImage(mediaDir, new Uint8Array(await file.arrayBuffer()), kind);
      if (!saved.ok) return c.json({ ok: false, error: saved.error }, 400);
      return c.json({ ok: true, url: saved.url }, 200);
    },
  );

  /* ---------------------------- 链接管理 ---------------------------- */

  app.get('/admin/links', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const slotRaw = c.req.query('slot');
    const slot: LinksSlot = slotRaw === 'home_panel' ? 'home_panel' : slotRaw === 'friendlink' ? 'friendlink' : 'header';
    const editId = intParam(c.req.query('edit'));
    const uploaded = c.req.query('icon');
    const saved = c.req.query('saved');

    if (slot === 'friendlink') {
      const editing = editId === undefined ? undefined : getFriendLink(db, editId);
      return page(c,
        LinksPage({
          csrfToken,
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          slot,
          links: [],
          groups: [],
          groupCounts: new Map(),
          friendLinks: listFriendLinksAdmin(db),
          ...(editing === undefined ? {} : { friendLinkEditing: editing }),
          ...(saved === undefined ? {} : { notice: '已保存。' }),
        }),
      );
    }

    const editing = editId === undefined ? undefined : getLink(db, editId);
    const creating = c.req.query('new') === '1';

    return page(c, 
      LinksPage({
        csrfToken,
        username: user.username,
        avatarUrl: avatarUrlOf(user.uid, user.avatar),
        slot,
        links: listLinks(db, slot),
        groups: listLinkGroups(db),
        groupCounts: countLinksByGroup(db),
        ...(editing === undefined ? {} : { editing }),
        ...(creating ? { creating: true } : {}),
        ...(uploaded === undefined || uploaded === '' ? {} : { uploadedIcon: uploaded }),
        ...(saved === undefined ? {} : { notice: forumNotice(saved, c.req.query('tag_failed')) }),
      }),
    );
  });

  /* ---------------------------- 友情链接（链接管理内） ---------------------------- */

  app.post('/admin/links/friendlink', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const editId = intParam(form['id']);
    const values = {
      name: (form['name'] ?? '').trim(),
      url: (form['url'] ?? '').trim(),
      sort: String(intOr(form['sort'], 0)),
    };
    const result = saveFriendLink(db, {
      ...(editId === undefined ? {} : { id: editId }),
      name: values.name,
      url: values.url,
      sort: intOr(values.sort, 0),
    });
    if (!result.ok) {
      const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
      const editing = editId === undefined ? undefined : getFriendLink(db, editId);
      return page(
        c,
        LinksPage({
          csrfToken,
          username: user.username,
          avatarUrl: avatarUrlOf(user.uid, user.avatar),
          slot: 'friendlink',
          links: [],
          groups: [],
          groupCounts: new Map(),
          friendLinks: listFriendLinksAdmin(db),
          ...(editing === undefined ? {} : { friendLinkEditing: editing }),
          friendLinkFormValues: values,
          friendLinkError: result.error,
        }),
        400,
      );
    }
    return c.redirect('/admin/links?slot=friendlink&saved=1', 302);
  });

  app.post('/admin/links/friendlink/delete', makeRequireCsrf(), async (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.redirect('/admin/login', 302);
    const form = await readForm(c);
    const id = intParam(form['id']);
    if (id === undefined) return c.text('id 非法', 400);
    deleteFriendLink(db, id);
    return c.redirect('/admin/links?slot=friendlink&saved=1', 302);
  });

  /** 链接保存失败时回填表单（带错误文案、不退化成裸文本） */
  function linkFormError(
    c: Context,
    slot: 'header' | 'home_panel',
    editingId: number | undefined,
    message: string,
    options: {
      readonly creating?: boolean;
      readonly values?: LinkFormValues;
    } & { readonly status?: ContentfulStatusCode } = {},
  ): Response {
    const user = currentUser(c);
    const csrfToken = ensureCsrfToken(c, isSecureRequest(c));
    const editing = editingId === undefined ? undefined : getLink(db, editingId);
    return page(
      c,
      LinksPage({
        csrfToken,
        username: user?.username ?? '',
        slot,
        links: listLinks(db, slot),
        groups: listLinkGroups(db),
        groupCounts: countLinksByGroup(db),
        ...(editing === undefined ? {} : { editing }),
        ...(options.creating === true ? { creating: true } : {}),
        ...(options.values === undefined ? {} : { formValues: options.values }),
        error: message,
      }),
      options.status ?? 400,
    );
  }

  app.post('/admin/links', makeRequireCsrf(), async (c) => {
    const form = await readForm(c);
    const slotRaw = form['slot'] ?? 'header';
    if (!isLinkSlot(slotRaw)) return c.text('slot 非法', 400);

    const editId = intParam(form['id']);
    const result = saveLink(db, {
      ...(editId === undefined ? {} : { id: editId }),
      slot: slotRaw,
      groupId: intOr(form['group_id'], 0),
      title: form['title'] ?? '',
      url: form['url'] ?? '',
      icon: form['icon'] ?? '',
      sort: intOr(form['sort'], 0),
      target: form['target'] ?? '_blank',
      visible: form['visible'] === '1',
    });

    if (!result.ok) {
      const values: LinkFormValues = {
        title: form['title'] ?? '',
        url: form['url'] ?? '',
        icon: form['icon'] ?? '',
        sort: String(intOr(form['sort'], 0)),
        groupId: String(intOr(form['group_id'], 0)),
        target: form['target'] ?? '_blank',
        visible: form['visible'] === '1',
      };
      return linkFormError(c, slotRaw, editId, result.error, {
        creating: editId === undefined,
        values,
      });
    }
    return c.redirect(`/admin/links?slot=${slotRaw}&saved=1`, 302);
  });

  app.post('/admin/links/delete', makeRequireCsrf(), async (c) => {
    const form = await readForm(c);
    const slotRaw = form['slot'] ?? 'header';
    const slot = isLinkSlot(slotRaw) ? slotRaw : 'header';
    const id = intParam(form['id']);
    if (id === undefined) return c.text('id 非法', 400);
    deleteLink(db, id);
    return c.redirect(`/admin/links?slot=${slot}&saved=1`, 302);
  });

  app.post('/admin/links/groups', makeRequireCsrf(), async (c) => {
    const form = await readForm(c);
    if (form['action'] === 'delete') {
      const id = intParam(form['id']);
      if (id === undefined) return c.text('id 非法', 400);
      saveLinkGroup(db, { action: 'delete', id });
      return c.redirect('/admin/links?slot=home_panel&saved=1', 302);
    }

    const editId = intParam(form['id']);
    const result = saveLinkGroup(db, {
      action: 'save',
      ...(editId === undefined ? {} : { id: editId }),
      title: form['title'] ?? '',
      sort: intOr(form['sort'], 0),
    });
    if (!result.ok) return linkFormError(c, 'home_panel', undefined, result.error);
    return c.redirect('/admin/links?slot=home_panel&saved=1', 302);
  });

  app.post(
    '/admin/links/upload-icon',
    bodyLimit({
      maxSize: UPLOAD_BODY_LIMIT,
      // 声明 content-length 的超限请求走这里
      onError: (c) =>
      (c.req.header('accept') ?? '').includes('application/json')
        ? c.json({ ok: false, error: '图标不能超过 2MB' }, 413)
        : c.text('图标不能超过 2MB', 413),
    }),
    makeRequireCsrf(),
    async (c) => {
      const form = await readForm(c);
      const slotRaw = form['slot'] ?? 'header';
      const slot = isLinkSlot(slotRaw) ? slotRaw : 'header';

      const body = await c.req.parseBody({ all: false });
      const file = body['icon'];
      // 弹窗内用 fetch 上传（期望 JSON）；传统表单提交（无 JS）仍走 302 回填
      const wantsJson =
        (c.req.header('accept') ?? '').includes('application/json') ||
        (c.req.header('x-requested-with') ?? '') === 'XMLHttpRequest';
      const fail = (message: string, status = 400): Response =>
        wantsJson
          ? c.json({ ok: false, error: message }, status as ContentfulStatusCode)
          : linkFormError(c, slot, undefined, message, { status: status as ContentfulStatusCode });
      if (!(file instanceof File)) return fail('请选择要上传的图片文件');

      // 流式 body（无 content-length）下 Hono bodyLimit 的 onError 返回值不会被采纳，
      // 因此这里再做一次显式体积判定，保证两条路径都以 413 结束。
      if (file.size > ICON_MAX_BYTES) return fail('图标不能超过 2MB', 413);

      let buffer: Buffer;
      try {
        buffer = Buffer.from(await file.arrayBuffer());
      } catch {
        return fail('读取上传文件失败，请重试');
      }

      const result = await saveIconUpload(mediaDir, buffer, file.name);
      if (!result.ok) return fail(result.error);

      if (wantsJson) return c.json({ ok: true, url: result.url }, 200);
      return c.redirect(`/admin/links?slot=${slot}&icon=${encodeURIComponent(result.url)}`, 302);
    },
  );

  /* ----------------------- 只读自检（后端） ----------------------- */

  app.get('/admin/whoami', (c) => {
    const user = currentUser(c);
    if (user === undefined) return c.json({ ok: false }, 401);
    return c.json({ ok: true, uid: user.uid, username: user.username, isAdmin: user.isAdmin });
  });
}
