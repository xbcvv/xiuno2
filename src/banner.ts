/**
 * 站点横幅（旧站 `ax_three_banner` 的整合升级，v1.0.14 起与轮播图同页管理）。
 *
 * 两类横幅都在 `banners` 表里，后台「轮播图」页统一增删改（弹窗）：
 * - `kind = 'home'`：首页顶部横幅（首页主栏最顶端，轮播图上方）；
 * - `kind = 'forum'`：某个版块顶部的横幅（`fid` 指定版块；一个版块可配多张，按 sort 取第一张可用的）。
 *
 * 设计取舍：
 * - **没配图 / 全部隐藏就完全不输出**，不留空白占位（用户明确要求）；
 * - 图片地址与跳转地址一律过 `normalizeImageUrl` / `normalizeBannerLink` 白名单：
 *   仅站内绝对路径（`/`开头）与 http(s)，挡掉 `javascript:` / `data:`；
 * - 高度 `0` 表示按位置 CSS 比例自适应，非 0 时按 px 裁切（上限 600）。
 */

import type { AppDatabase } from './db.js';
import { readSetting, writeSetting } from './settings.js';
import { normalizeBannerLink, normalizeImageUrl } from './carousel.js';

/** 前台渲染用的横幅数据（只保留可用字段） */
export interface BannerView {
  /** 图片地址 */
  image: string;
  /** 点击跳转（空 = 不可点） */
  url: string;
  /** 高度覆盖（0 = 用 CSS 默认高度） */
  height: number;
  /** alt / aria-label */
  title: string;
}

/** 后台横幅管理行（含隐藏项） */
export interface BannerRow {
  id: number;
  kind: string;
  fid: number;
  title: string;
  image: string;
  url: string;
  height: number;
  sort: number;
  visible: number;
  create_date: number;
}

export interface BannerInput {
  readonly id?: number | undefined;
  /** 'home' | 'forum' */
  readonly kind: string;
  readonly fid: number;
  readonly title: string;
  readonly image: string;
  readonly url: string;
  readonly height: number;
  readonly sort: number;
  readonly visible: boolean;
}

export type SaveBannerResult = { ok: true; id: number } | { ok: false; error: string };

function rowToView(row: Pick<BannerRow, 'image' | 'url' | 'height' | 'title' | 'fid' | 'kind'>): BannerView | undefined {
  const image = normalizeImageUrl(row.image);
  if (image === '') return undefined;
  const height = Number.isFinite(row.height) && row.height > 0 ? Math.min(600, Math.round(row.height)) : 0;
  return {
    image,
    url: normalizeBannerLink(row.url),
    height,
    title: row.title.trim() !== '' ? row.title.trim() : row.kind === 'forum' ? `版块 ${row.fid}` : '',
  };
}

/** 后台横幅列表（kind 可过滤；fid 仅 kind='forum' 有用） */
export function listAllBanners(db: AppDatabase, kind?: string): BannerRow[] {
  if (kind === 'home' || kind === 'forum') {
    return db
      .prepare('SELECT * FROM banners WHERE kind = ? ORDER BY fid ASC, sort DESC, id ASC')
      .all(kind) as BannerRow[];
  }
  return db.prepare('SELECT * FROM banners ORDER BY kind ASC, fid ASC, sort DESC, id ASC').all() as BannerRow[];
}

/** 前台首页横幅：启用且已配图的第一张；没有返回 undefined */
export function loadHomeBanner(db: AppDatabase): BannerView | undefined {
  const row = db
    .prepare("SELECT * FROM banners WHERE kind = 'home' AND visible = 1 ORDER BY sort DESC, id ASC")
    .all() as BannerRow[];
  for (const item of row) {
    const view = rowToView(item);
    if (view !== undefined) return view;
  }
  return undefined;
}

/** 前台版块横幅：该版块启用且已配图的第一张；没有返回 undefined */
export function loadForumBanner(db: AppDatabase, fid: number): BannerView | undefined {
  if (!Number.isSafeInteger(fid) || fid <= 0) return undefined;
  const row = db
    .prepare("SELECT * FROM banners WHERE kind = 'forum' AND fid = ? AND visible = 1 ORDER BY sort DESC, id ASC")
    .all(fid) as BannerRow[];
  for (const item of row) {
    const view = rowToView(item);
    if (view !== undefined) return view;
  }
  return undefined;
}

/** 后台「轮播图」页用：按版块分组的横幅映射 fid → 可见的横幅行（含隐藏项，展示用） */
export function listForumBannersByFid(db: AppDatabase): Map<number, BannerRow[]> {
  const out = new Map<number, BannerRow[]>();
  const rows = listAllBanners(db, 'forum');
  for (const row of rows) {
    const bucket = out.get(row.fid);
    if (bucket === undefined) out.set(row.fid, [row]);
    else bucket.push(row);
  }
  return out;
}

function validateBanner(db: AppDatabase, input: BannerInput): string | undefined {
  const kind = input.kind === 'forum' ? 'forum' : 'home';
  if (kind === 'forum') {
    if (!Number.isSafeInteger(input.fid) || input.fid <= 0) return '请选择横幅所属的版块';
    const forum = db.prepare('SELECT fid FROM forums WHERE fid = ?').get(input.fid) as { fid: number } | undefined;
    if (forum === undefined) return '所选版块不存在';
  }
  const image = (input.image ?? '').trim();
  if (image === '') return '请先上传或填写横幅图片地址';
  if (normalizeImageUrl(image) === '') return '横幅图片地址只支持站内路径（以 / 开头）或 http(s) 地址';
  const url = (input.url ?? '').trim();
  if (url !== '' && normalizeBannerLink(url) === '') return '跳转地址只支持站内路径（以 / 开头）或 http(s) 地址';
  if (!Number.isSafeInteger(input.height) || input.height < 0 || input.height > 600) {
    return '横幅高度只接受 0–600 的整数（0 = 按位置比例自适应）';
  }
  if (!Number.isSafeInteger(input.sort)) return '排序必须是整数';
  return undefined;
}

/** 新增 / 修改一条横幅 */
export function saveBanner(db: AppDatabase, input: BannerInput): SaveBannerResult {
  const error = validateBanner(db, input);
  if (error !== undefined) return { ok: false, error };

  const kind = input.kind === 'forum' ? 'forum' : 'home';
  const fid = kind === 'forum' ? input.fid : 0;
  // 空标题在 kind='forum' 时兜底为版块名（前台 alt 与后台列表好看些），其余送空串
  let title = (input.title ?? '').trim().slice(0, 60);
  if (title === '' && kind === 'forum') {
    const forum = db.prepare('SELECT name FROM forums WHERE fid = ?').get(fid) as { name: string } | undefined;
    if (forum !== undefined) title = forum.name;
  }
  const image = input.image.trim();
  const url = (input.url ?? '').trim();
  const height = Math.min(600, Math.max(0, Math.round(input.height)));
  const sort = Number.isSafeInteger(input.sort) ? input.sort : 0;
  const visible = input.visible ? 1 : 0;

  if (input.id === undefined) {
    const info = db
      .prepare(
        `INSERT INTO banners (kind, fid, title, image, url, height, sort, visible, create_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(kind, fid, title, image, url, height, sort, visible, Math.floor(Date.now() / 1000));
    return { ok: true, id: Number(info.lastInsertRowid) };
  }

  const existing = db.prepare('SELECT id FROM banners WHERE id = ?').get(input.id) as { id: number } | undefined;
  if (existing === undefined) return { ok: false, error: '横幅不存在' };
  db.prepare(
    'UPDATE banners SET kind = ?, fid = ?, title = ?, image = ?, url = ?, height = ?, sort = ?, visible = ? WHERE id = ?',
  ).run(kind, fid, title, image, url, height, sort, visible, input.id);
  return { ok: true, id: input.id };
}

/** 删除一条横幅 */
export function deleteBanner(db: AppDatabase, id: number): void {
  db.prepare('DELETE FROM banners WHERE id = ?').run(id);
}

/**
 * 旧版本（v1.0.13）把首页横幅存在 settings 的 `banner.home.*`。
 * 迁移到 banners 表（只做一次：banners 里没有 home 行且老 image 非空）。
 * 返回是否发生了迁移。
 */
export function migrateHomeBannerSetting(db: AppDatabase): boolean {
  const existing = db.prepare("SELECT id FROM banners WHERE kind = 'home'").get() as { id: number } | undefined;
  if (existing !== undefined) return false;
  const image = normalizeImageUrl(readSetting(db, 'banner.home.image'));
  if (image === '') return false;
  const heightRaw = Number(readSetting(db, 'banner.home.height'));
  const height = Number.isFinite(heightRaw) && heightRaw > 0 ? Math.min(600, Math.round(heightRaw)) : 0;
  db.prepare(
    `INSERT INTO banners (kind, fid, title, image, url, height, sort, visible, create_date)
     VALUES ('home', 0, ?, ?, ?, ?, 0, 1, ?)`,
  ).run(
    readSetting(db, 'banner.home.title').trim(),
    image,
    normalizeBannerLink(readSetting(db, 'banner.home.url')),
    height,
    Math.floor(Date.now() / 1000),
  );
  // 清空旧值，避免下次再迁（横幅已进表）
  writeSetting(db, 'banner.home.image', '');
  return true;
}
