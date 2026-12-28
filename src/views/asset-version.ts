/**
 * 静态资源版本号（由 scripts/stamp-assets.mjs 在构建时生成，勿手改）。
 *
 * `/static/*` 响应带 `max-age=86400`，改 css/js 后必须换 URL 才能让浏览器重新取。
 * `npm run build` 会先把 BUILD_STAMP 写成当前时间，因此每次构建的版本串都不同。
 */

export const APP_VERSION = '1.0.31';

/** 构建时间戳（YYYYMMDDHHmmss） */
export const BUILD_STAMP = '20261228041143';

/** 静态资源版本串：版本号 + 构建时间戳 */
export const ASSET_VERSION = `${APP_VERSION}-${BUILD_STAMP}`;

/** 给站内静态资源加 `?v=` 缓存破坏参数（外链不动） */
export function assetUrl(path: string): string {
  if (!path.startsWith('/static/')) return path;
  if (/[?&]v=/.test(path)) return path;
  return path.includes('?') ? `${path}&v=${ASSET_VERSION}` : `${path}?v=${ASSET_VERSION}`;
}
