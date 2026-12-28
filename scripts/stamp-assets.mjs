/**
 * 构建前给静态资源版本号打时间戳（PR-011）。
 *
 * 背景：`/static/*` 响应带 `max-age=86400`，改完 css/js 若不换 URL，浏览器会继续用旧文件。
 * 只靠人工改常量会忘（1.0.10 就踩过）。
 *
 * 做法：把 `src/views/asset-version.ts` 里的 BUILD_STAMP 改成当前时间，每次构建都不同；
 * 版本串 = `<package.json version>-<stamp>`，既看得出是哪个版本，又保证缓存必失效。
 *
 * v1.0.17（AUD-001）：原先每次构建整文件重写，会抹掉 `assetUrl()` 里的去重守卫；
 * 现改为「文件已存在就只替换 APP_VERSION / BUILD_STAMP 两行」，模板仅在文件缺失时兜底生成。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = 'src/views/asset-version.ts';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

const template = `/**
 * 静态资源版本号（由 scripts/stamp-assets.mjs 在构建时生成，勿手改）。
 *
 * \`/static/*\` 响应带 \`max-age=86400\`，改 css/js 后必须换 URL 才能让浏览器重新取。
 * \`npm run build\` 会先把 BUILD_STAMP 写成当前时间，因此每次构建的版本串都不同。
 */

export const APP_VERSION = '${pkg.version}';

/** 构建时间戳（YYYYMMDDHHmmss） */
export const BUILD_STAMP = '${stamp}';

/** 静态资源版本串：版本号 + 构建时间戳 */
export const ASSET_VERSION = \`\${APP_VERSION}-\${BUILD_STAMP}\`;

/** 给站内静态资源加 \`?v=\` 缓存破坏参数（外链不动；已带 \`v=\` 的不重复追加） */
export function assetUrl(path: string): string {
  if (!path.startsWith('/static/')) return path;
  if (/[?&]v=/.test(path)) return path;
  return path.includes('?') ? \`\${path}&v=\${ASSET_VERSION}\` : \`\${path}?v=\${ASSET_VERSION}\`;
}
`;

let content;
if (existsSync(file)) {
  const existing = readFileSync(file, 'utf8');
  if (/export const BUILD_STAMP = '[^']*';/.test(existing)) {
    // 只改版本两行，保留 assetUrl 等实现（AUD-001：避免整文件重写把修复抹掉）
    content = existing
      .replace(/export const APP_VERSION = '[^']*';/, `export const APP_VERSION = '${pkg.version}';`)
      .replace(/export const BUILD_STAMP = '[^']*';/, `export const BUILD_STAMP = '${stamp}';`);
  } else {
    content = template;
  }
} else {
  content = template;
}

writeFileSync(file, content, 'utf8');
console.log(`[stamp-assets] ${pkg.version}-${stamp}`);
