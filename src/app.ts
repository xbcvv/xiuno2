/**
 * Hono 应用装配。
 *
 * 与进程启动（server.ts）分离，便于测试用内存库直接挂载整个应用。
 * 数据库实例通过参数注入，模块内不读取全局状态。
 */

import { Hono } from 'hono';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppDatabase } from './db.js';
import { ensureAdminSchema, purgeExpiredSessionsSafe } from './admin/bootstrap.js';
import { ensureRuntimeSchema } from './db/runtime-schema.js';
import { migrateLegacyImg, migrateMediaLayout } from './db/media-migration.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAssetRoutes, registerPublicRoutes } from './routes/assets.js';
import { registerForumRoutes } from './routes/forum.js';
import { registerHomeRoutes } from './routes/home.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerTagRoutes } from './routes/tag.js';
import { registerThreadRoutes } from './routes/thread.js';
import { registerPostRoutes } from './routes/post.js';
import { registerModeratorRoutes } from './routes/moderator.js';
import { registerUserRoutes } from './routes/user.js';
import { ErrorPage, errorTitle } from './views/error.js';

export interface AppOptions {
  db: AppDatabase;
  /** 运行期数据根目录（用户内容静态资源从 `${dataDir}/upload` 读取） */
  dataDir: string;
  /** 站点媒体目录（图标墙 / 轮播 / 横幅 / 站点图），对外 `/media/*`；默认 `<dataDir>/media` */
  mediaDir?: string;
  /** 项目自带前端资源目录（CSS / 默认头像），对应 URL 前缀 `/static/`；默认取包内 public（已按测试场景放宽为可选） */
  publicDir?: string;
  /** 进程启动时间（毫秒），/healthz 用 */
  startedAt?: number;
  /** 关闭回调（测试可注入） */
  onClose?: () => void;
}

/** 视图层渲染结果统一转字符串（Hono JSX 返回 HtmlEscapedString） */
export async function htmlResponse(content: unknown, status = 200): Promise<Response> {
  const body = typeof content === 'string' ? content : String(content);
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

/**
 * 带 cookie 支持的 HTML 响应。
 *
 * 必须走 `c.html()`：`new Response()` 会丢掉 `setCookie()` 暂存在上下文里的
 * `set-cookie` 头（CSRF / 会话 cookie 全丢，表现为「登录后仍显示登录」）。
 * 返回 `Response` 可直接从路由 `return`。
 */
export function htmlResponseOf(c: Context, content: unknown, status = 200): Response {
  const body = typeof content === 'string' ? content : String(content);
  return c.html(body, status as ContentfulStatusCode);
}

/** 默认前端资源目录：dist/src/app.js → ../../public（仓库根下的 public） */
function defaultPublicDir(): string {
  return fileURLToPath(new URL('../../public', import.meta.url));
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const startedAt = options.startedAt ?? Date.now();

  app.onError((err, c) => {
    console.error('[xiuno2] 未捕获异常:', err instanceof Error ? err.message : String(err));
    const status = 500;
    const accepts = c.req.header('accept') ?? '';
    if (!accepts.includes('text/html')) {
      return c.json({ ok: false, error: errorTitle(status) }, status);
    }
    return c.html(String(ErrorPage({ status, message: '服务暂时不可用，请稍后再试。' })), status);
  });

  app.notFound((c) => {
    const accepts = c.req.header('accept') ?? '';
    if (!accepts.includes('text/html')) {
      return c.json({ ok: false, error: errorTitle(404) }, 404);
    }
    return c.html(String(ErrorPage({ status: 404, message: '链接可能已失效，或者你访问的地址有误。' })), 404);
  });

  app.get('/healthz', (c) => {
    const version = options.db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('version') as
      | { value?: string }
      | undefined;
    return c.json({
      ok: true,
      schemaVersion: version?.value === undefined ? null : Number(version.value),
      uptime: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
    });
  });

  registerUserRoutes(app, options.db, options.dataDir);
  registerHomeRoutes(app, options.db);
  registerForumRoutes(app, options.db);
  registerThreadRoutes(app, options.db);
  registerPostRoutes(app, options.db, options.dataDir);
  registerModeratorRoutes(app, options.db, options.dataDir);
  registerTagRoutes(app, options.db);
  registerSearchRoutes(app, options.db);
  const mediaDir = options.mediaDir ?? join(options.dataDir, 'media');
  // 1.0.26 媒体目录迁移：/data/img 运营图 → mediaDir，DB 里的 /img/<运营子目录>/ 改写为 /media/
  // （幂等：mediaDir 下写标记文件后不再重复；纯磁盘+DB 操作，不依赖请求）
  try {
    migrateMediaLayout(options.db, options.dataDir, mediaDir);
    // 1.0.28 第二步：把 img/ 里剩下的历史图整体搬到 media/icon/legacy/ 并改写 DB 引用，
    // 之后 img/ 即可安全删除（删除动作不在启动时自动做，需人工确认后执行）。
    migrateLegacyImg(options.db, options.dataDir, mediaDir);
  } catch {
    // 迁移失败不阻塞启动：静态路由回落到新目录，旧引用 404 由用户重传即可
  }
  registerAssetRoutes(app, options.dataDir, mediaDir);
  registerPublicRoutes(app, options.publicDir ?? defaultPublicDir());

  // 后台：会话表随装配幂等创建（存量库无需迁移即可用）
  ensureAdminSchema(options.db);
  // 业务表增量列（版块 banner 等）：存量库补列，新库已在 schema.sql 建好
  ensureRuntimeSchema(options.db);
  purgeExpiredSessionsSafe(options.db);
  registerAdminRoutes(app, { db: options.db, dataDir: options.dataDir, mediaDir });

  return app;
}
