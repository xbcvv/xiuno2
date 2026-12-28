/**
 * 后台运行期取值（纯函数，便于测试）。
 */

import type { Context } from 'hono';

/** 是否为生产环境（仅作信息用；cookie 的 Secure 已改为按请求协议判定） */
export function isProduction(): boolean {
  return process.env['NODE_ENV'] === 'production';
}

/**
 * 本次请求是否应当给 cookie 加 `Secure`。
 *
 * 以前按 `NODE_ENV=production` 一刀切，结果容器以 production 跑在纯 HTTP 的调试端口上时，
 * Chrome 不会保存 Secure 的会话/CSRF cookie —— 登录后立刻被弹回登录页，看起来像密码错。
 * 现在按请求本身判定：
 * 1. 反代头 `X-Forwarded-Proto`（Lucky / nginx 终止 TLS 后转发）优先；
 * 2. 否则看请求 URL 协议。
 */
export function isSecureRequest(c: Context): boolean {
  const forwarded = c.req.header('x-forwarded-proto');
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    const first = forwarded.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
    if (first === 'http') return false;
  }
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}