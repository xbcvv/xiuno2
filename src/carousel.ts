/**
 * 首页轮播图（旧站 `a8c5_carousel` 的整合升级）。
 *
 * 设计取舍：
 * - 旧站轮播把图片链接用 `|` 拼成一个 textarea，改一张图要改一整行字符串，容易错位；
 *   这里改成**一张图一行记录**（`carousels` 表），后台可单独增删改排序，前台按 sort 输出。
 * - 站点横幅（首页顶部 / 版块顶部）已独立到 `src/banner.ts`（`banners` 表，v1.0.14 起
 *   与轮播图在后台同一页「轮播图」管理）。
 * - **没配图就完全不输出**（不留空白占位），这是用户明确要求的行为。
 */

import type { AppDatabase } from './db.js';
import { readSetting } from './settings.js';

/** 轮播图一条 */
export interface CarouselRow {
  id: number;
  title: string;
  image: string;
  url: string;
  sort: number;
  visible: number;
  create_date: number;
}

export interface CarouselView {
  id: number;
  title: string;
  image: string;
  url: string;
}

/**
 * 只接受站内绝对路径（`/media/...`，历史值 `/img/...`）或 http(s) 绝对地址。
 *
 * 后台表单里能填任意字符串，前台会直接写进 `<img src>`，所以在这里统一过一遍，
 * 挡掉 `javascript:` / `data:` 之类的协议。
 */
export function normalizeImageUrl(raw: string): string {
  const value = (raw ?? '').trim();
  if (value === '') return '';
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) return value;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(value)) return value;
  return '';
}

/** 可点击链接：站内相对路径 / http(s) */
export function normalizeBannerLink(raw: string): string {
  const value = (raw ?? '').trim();
  if (value === '') return '';
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) return value;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(value)) return value;
  return '';
}

/* ------------------------------ 轮播图 ------------------------------ */

/** 前台轮播：仅启用且已配图的记录，sort 降序 */
export function listCarouselsForFront(db: AppDatabase): CarouselView[] {
  const rows = db
    .prepare('SELECT id, title, image, url FROM carousels WHERE visible = 1 ORDER BY sort DESC, id ASC')
    .all() as Array<{ id: number; title: string; image: string; url: string }>;
  return rows
    .map((row) => ({
      id: row.id,
      title: row.title,
      image: normalizeImageUrl(row.image),
      url: normalizeBannerLink(row.url),
    }))
    .filter((row) => row.image !== '');
}

/** 后台轮播列表（含隐藏项） */
export function listAllCarousels(db: AppDatabase): CarouselRow[] {
  return db
    .prepare('SELECT id, title, image, url, sort, visible, create_date FROM carousels ORDER BY sort DESC, id ASC')
    .all() as CarouselRow[];
}

export interface CarouselInput {
  readonly id?: number | undefined;
  readonly title: string;
  readonly image: string;
  readonly url: string;
  readonly sort: number;
  readonly visible: boolean;
}

export type SaveCarouselResult = { ok: true; id: number } | { ok: false; error: string };

/** 新增 / 修改一条轮播图 */
export function saveCarousel(db: AppDatabase, input: CarouselInput): SaveCarouselResult {
  const image = (input.image ?? '').trim();
  if (image === '') return { ok: false, error: '请先上传或填写轮播图片地址' };
  if (normalizeImageUrl(image) === '') return { ok: false, error: '轮播图片地址只支持站内路径（以 / 开头）或 http(s) 地址' };
  const url = (input.url ?? '').trim();
  if (url !== '' && normalizeBannerLink(url) === '') return { ok: false, error: '跳转地址只支持站内路径（以 / 开头）或 http(s) 地址' };

  const title = (input.title ?? '').trim().slice(0, 60);
  const sort = Number.isSafeInteger(input.sort) ? input.sort : 0;
  const visible = input.visible ? 1 : 0;

  if (input.id === undefined) {
    const info = db
      .prepare('INSERT INTO carousels (title, image, url, sort, visible, create_date) VALUES (?, ?, ?, ?, ?, ?)')
      .run(title, image, url, sort, visible, Math.floor(Date.now() / 1000));
    return { ok: true, id: Number(info.lastInsertRowid) };
  }

  const existing = db.prepare('SELECT id FROM carousels WHERE id = ?').get(input.id) as { id: number } | undefined;
  if (existing === undefined) return { ok: false, error: '轮播图不存在' };
  db.prepare('UPDATE carousels SET title = ?, image = ?, url = ?, sort = ?, visible = ? WHERE id = ?').run(
    title,
    image,
    url,
    sort,
    visible,
    input.id,
  );
  return { ok: true, id: input.id };
}

/** 删除一条轮播图 */
export function deleteCarousel(db: AppDatabase, id: number): void {
  db.prepare('DELETE FROM carousels WHERE id = ?').run(id);
}

/* ------------------------------ 轮换时长 ------------------------------ */

/** 轮换时长默认值（秒）与允许范围 */
export const CAROUSEL_INTERVAL_DEFAULT = 5;
export const CAROUSEL_INTERVAL_MIN = 1;
export const CAROUSEL_INTERVAL_MAX = 600;

/**
 * 读取轮播轮换时长（秒）。
 *
 * 存于设置项 `carousel.interval`（后台「设置 → 轮播与横幅」可改）；未设置或非法时回落默认 5 秒。
 */
export function readCarouselInterval(db: AppDatabase): number {
  const raw = readSetting(db, 'carousel.interval').trim();
  const num = Number(raw);
  if (raw === '' || !Number.isFinite(num) || num <= 0) return CAROUSEL_INTERVAL_DEFAULT;
  return Math.min(CAROUSEL_INTERVAL_MAX, Math.max(CAROUSEL_INTERVAL_MIN, Math.round(num)));
}
