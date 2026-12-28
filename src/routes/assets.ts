/**
 * `GET /media/*` 与 `GET /upload/*`：静态资源直出。
 *
 * 安全：路径校验与 realpath 校验都在 `src/assets.ts`，这里只负责响应。
 * 越权/穿越一律 404，不返回文件内容也不泄露路径。
 */

import type { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { ASSET_CACHE_CONTROL, assetRootPath, resolveAsset } from '../assets.js';

/** 目录前缀 → 静态根（media = 站点运营图，upload = 用户内容） */
const PREFIXES: ReadonlyArray<{ prefix: string; root: 'media' | 'upload' }> = [
  { prefix: '/media/', root: 'media' },
  { prefix: '/upload/', root: 'upload' },
];

function notFound(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function registerAssetRoutes(app: Hono, dataDir: string, mediaDir: string): void {
  for (const { prefix, root } of PREFIXES) {
    app.get(`${prefix}*`, async (c) => {
      const pathname = new URL(c.req.url).pathname;
      const relative = pathname.slice(prefix.length);

      const resolved = await resolveAsset(assetRootPath(dataDir, mediaDir, root), relative);
      if (!resolved.ok) {
        // 两种失败对外一致：不区分「路径非法」与「不存在」
        return notFound();
      }

      let body: Buffer;
      try {
        body = await readFile(resolved.absolutePath);
      } catch {
        return notFound();
      }

      const headers: Record<string, string> = {
        'content-type': resolved.contentType,
        'content-length': String(body.byteLength),
        'cache-control': ASSET_CACHE_CONTROL,
        'x-content-type-options': 'nosniff',
      };
      // AUD-027：SVG 同源直出可执行内嵌脚本，强制以附件方式下载/加沙箱
      if (resolved.contentType.startsWith('image/svg+xml')) {
        headers['content-disposition'] = 'attachment';
        headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
      }
      return new Response(new Uint8Array(body), { status: 200, headers });
    });
  }
}

/**
 * `GET /static/*`：项目自带的前端静态资源（public/ 目录：CSS、默认头像、图标）。
 *
 * 这批资源随构建产物发布，与运营数据（img/upload）分开，避免被后台图标上传覆盖。
 */
export function registerPublicRoutes(app: Hono, publicDir: string): void {
  app.get('/static/*', async (c) => {
    const pathname = new URL(c.req.url).pathname;
    const relative = decodeURIComponent(pathname.slice('/static/'.length));

    // 目录穿越防护：拒绝 . / .. 段、反斜杠、空字节
    if (relative === '' || relative.includes('\0') || relative.includes('\\')) return notFound();
    const segments = relative.split('/');
    if (segments.some((s) => s === '' || s === '.' || s === '..')) return notFound();

    const absolute = resolve(publicDir, ...segments);
    if (!absolute.startsWith(resolve(publicDir) + sep)) return notFound();

    try {
      const body = await readFile(absolute);
      const ext = extname(absolute).toLowerCase();
      const type = STATIC_TYPES[ext] ?? 'application/octet-stream';
      return new Response(new Uint8Array(body), {
        status: 200,
        headers: {
          'content-type': type,
          'content-length': String(body.byteLength),
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return notFound();
    }
  });
}

const STATIC_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  // FontAwesome 4.6.3 的字体文件（bootstrap.css 里 @font-face 引用 ../font/*）
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.svg': 'image/svg+xml',
};
