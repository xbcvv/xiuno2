/**
 * 站点媒体目录（运营图）布局：`<mediaDir>/<kind>/<YYYYMM>/<文件名>`。
 *
 * 为什么独立于帖子附件：
 * - 帖子附件、头像属「用户内容」，沿用 `/upload/*` 路径，与旧站一致；
 * - 站点运营图（图标墙图标、轮播、横幅、站点图、版块图标）是「站点资产」，
 *   统一放 `<mediaDir>`（默认 `<dataDir>/media`）并被 `/media/*` 直出，
 *   备份只需拷这一个目录，也不会混进 `/data/img` 这种与旧站历史结构同名的目录。
 *
 * DB 里存的都是**对外 URL**（`/media/...`），因此 mediaDir 可整体搬移，
 * 搬迁后按 `MEDIA_URL_TO_PATH` 规则重写 DB 即可，代码无需改动。
 */

/** 媒体种类 → 子目录名（也是 URL 里的第二段） */
export const MEDIA_KINDS = ['icon', 'banner', 'carousel', 'site', 'forum'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** 对外 URL 根。站内绝对路径：`/media/...` */
export const MEDIA_URL_PREFIX = '/media/';

/** 是否属于本站媒体 URL */
export function isMediaUrl(value: string): boolean {
  return value.trim().startsWith(MEDIA_URL_PREFIX);
}

/** 是否接受为站点媒体地址：本站 `/media/...`、旧站迁移 `/img/...`（只读保留）、http(s) 外链 */
export function isAcceptableMediaUrl(value: string): boolean {
  const v = value.trim();
  if (v === '') return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\')) return true;
  return false;
}

/** `<kind>/<YYYYMM>` 子目录（相对 mediaDir） */
export function mediaSubDir(kind: MediaKind, now: Date = new Date()): string {
  const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  return `${kind}/${month}`;
}

/** 由相对路径拼对外 URL */
export function mediaUrl(relative: string): string {
  return `${MEDIA_URL_PREFIX}${relative.replace(/^\/+/, '')}`;
}

/**
 * DB 值重写规则：旧 `/img/<运营子目录>/...` → `/media/<同样子目录>/...`
 *
 * 只重写已知的运营子目录（icon/banner/carousel/site/forum/nav），
 * 其余 `/img/*`（迁移来的历史图片）保持原样，避免把旧站图片路径改坏。
 */
const LEGACY_MEDIA_PATH = /^\/img\/(nav|icon|banner|carousel|site|forum)\//;

export function rewriteLegacyMediaUrl(value: string): string {
  const v = value.trim();
  if (!LEGACY_MEDIA_PATH.test(v)) return value;
  return v.replace(/^\/img\//, MEDIA_URL_PREFIX);
}
