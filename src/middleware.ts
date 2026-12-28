/**
 * 后台鉴权中间件。
 *
 * - `requireAdmin`：无有效会话 → 302 `/admin/login`；非管理员组 → 403；管理员 → 放行。
 * - `requireCsrf`：POST 表单校验 CSRF（cookie 与字段相等）。
 *
 * 判断集中在中间件，路由函数拿到的上下文必然已认证且已过 CSRF。
 */

import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { AppDatabase } from './db.js';
import { isSecureRequest } from './admin/env.js';
import { CSRF_FIELD, SESSION_COOKIE } from './admin/schema.js';
import { clearSessionCookie, sessionUserFromRequest, verifyCsrf, type SessionUser } from './session.js';

/** 中间件把当前用户与已解析表单挂到上下文，供后续 handler 读取 */
declare module 'hono' {
  interface ContextVariableMap {
    adminUser?: SessionUser;
    csrfToken?: string;
    formBody?: Readonly<Record<string, string>>;
    /** 原始表单文本（`readForm` 只留同名多值的最后一条，勾选框这类多值字段要读这里） */
    formRaw?: string;
  }
}

/** 读取当前请求用户（中间件已放行时必然存在） */
export function currentUser(c: Context): SessionUser | undefined {
  return c.get('adminUser');
}

/** 未认证时的跳转目标 */
export const LOGIN_PATH = '/admin/login';

/** HTML/JSON 双形态 403 */
export function forbidden(c: Context, message: string): Response {
  const accepts = c.req.header('accept') ?? '';
  if (accepts.includes('application/json')) {
    return c.json({ ok: false, error: message }, 403);
  }
  return new Response(message, {
    status: 403,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/** 生成 `requireAdmin` 中间件 */
/** 请求是否为「AJAX / API」调用（按 Accept 或 X-Requested-With 判断） */
export function wantsJsonResponse(c: Context): boolean {
  const accept = c.req.header('accept') ?? '';
  return accept.includes('application/json') || (c.req.header('x-requested-with') ?? '') === 'XMLHttpRequest';
}

export function makeRequireAdmin(db: AppDatabase): MiddlewareHandler {
  return async (c, next) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) {
      // 会话失效：顺手清掉陈旧 cookie（浏览器里可能还挂着已删除的 sid）
      const cookie = c.req.header('cookie') ?? '';
      if (cookie.includes(`${SESSION_COOKIE}=`)) {
        clearSessionCookie(c, isSecureRequest(c));
      }
      // AJAX 调用不能 302 到登录页：fetch 会自动跟随重定向拿到 200 的整页 HTML，
      // 前端无法分辨，表现为「HTTP 200 上传失败」。直接回 401 JSON 让调用方提示重新登录。
      if (wantsJsonResponse(c)) {
        return c.json({ ok: false, error: '登录已失效，请重新登录' }, 401);
      }
      return c.redirect(LOGIN_PATH, 302);
    }
    c.set('adminUser', user);
    if (!user.isAdmin) return forbidden(c, '当前账号不是管理员，无法访问后台。');
    await next();
    return undefined;
  };
}

/**
 * 生成 `requireCsrf` 中间件。
 *
 * 解析 `application/x-www-form-urlencoded` 表单并缓存到 `formBody`；
 * cookie 与字段不一致或缺一即 403。
 */
export function makeRequireCsrf(): MiddlewareHandler {
  return async (c, next) => {
    let form: Readonly<Record<string, string>>;
    try {
      // 先留一份原始文本：`parseBody({all:false})` 会丢掉同名多值字段（勾选框）。
      // 注意不能 clone：hono 的 Request 在测试与生产适配器上的 clone 语义不一致（实测拿到 500 unusable），
      // 这里直接读一次文本，再手工文本解析，`readForm` 后续只读缓存。
      const contentType = c.req.header('content-type') ?? '';
      if (contentType.includes('application/x-www-form-urlencoded')) {
        const raw = await c.req.raw.text();
        c.set('formRaw', raw);
        const parsed: Record<string, string> = {};
        for (const [key, value] of new URLSearchParams(raw)) parsed[key] = value;
        c.set('formBody', parsed);
        form = parsed;
      } else {
        c.set('formRaw', '');
        form = await readForm(c);
      }
    } catch {
      return new Response('表单解析失败', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const token = form[CSRF_FIELD] ?? '';
    if (!verifyCsrf(c, token)) {
      if (wantsJsonResponse(c)) {
        return c.json({ ok: false, error: 'CSRF 校验失败，请刷新页面后重试' }, 403);
      }
      return new Response('CSRF 校验失败，请刷新页面后重试。', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    await next();
    return undefined;
  };
}

/** 读取表单（只缓存字符串字段，文件字段忽略） */
export async function readForm(c: Context): Promise<Readonly<Record<string, string>>> {
  const cached = c.get('formBody');
  if (cached !== undefined) return cached;
  const body = await c.req.parseBody({ all: false });
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === 'string') out[key] = value;
  }
  c.set('formBody', out);
  return out;
}

/** 在路由组上一次性注册鉴权（`app.use('/admin/*', mw)`） */
export function registerAdminGuard(app: Hono, db: AppDatabase): void {
  app.use('/admin/*', makeRequireAdmin(db));
}
