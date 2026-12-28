/**
 * 前台横幅 / 轮播渲染件。
 *
 * 规则（用户 2026-12-25 要求）：
 * - **没配图就完全不输出**，不留空白占位；
 * - 首页横幅与版块横幅分开配图，尺寸由各自位置自适应（宽度铺满、高度按比例/可覆盖）；
 * - 轮播图仅首页显示，只有一张图时不渲染切换控件；
 * - 图片与跳转地址在 `carousel.ts` 里已过白名单（站内路径 / http(s)），这里只负责排版与转义。
 */

import type { FC } from 'hono/jsx';
import type { BannerView } from '../banner.js';
import type { CarouselView } from '../carousel.js';
import { assetUrl } from './asset-version.js';

/** 横幅高度：用户填了 12–600 就用它，否则走 CSS 自适应比例 */
/** 一张横幅图（有跳转地址才包 <a>） */
export const BannerBlock: FC<{ banner: BannerView | undefined }> = (props) => {
  const banner = props.banner;
  if (banner === undefined || banner.image === '') return null;
  const alt = bannerAlt(banner);
  // 高度覆盖：后台填了 px 时用内联 style（AUD-004：此前 bannerStyle 定义了但没用）
  const style = banner.height > 0 ? { height: `${banner.height}px` } : undefined;
  return (
    <div class="card banner-block mb-3" data-banner="1" style={style}>
      {banner.url === '' ? (
        <img class="banner-image" src={banner.image} alt={alt} loading="lazy" />
      ) : (
        <a href={banner.url} rel="noopener noreferrer">
          <img class="banner-image" src={banner.image} alt={alt} loading="lazy" />
        </a>
      )}
    </div>
  );
};

/** 首页轮播（旧站 `a8c5_carousel` 升级版）；没有可用图片时不输出 */
export const CarouselBlock: FC<{ items: readonly CarouselView[]; intervalSeconds?: number | undefined }> = (props) => {
  if (props.items.length === 0) return null;
  const slides = props.items;
  const multiple = slides.length > 1;
  const first = slides[0]!;
  // 轮换时长：后台「轮播与横幅」设置项 carousel.interval（秒），默认 5 秒，限 1–600
  const rawSeconds = props.intervalSeconds;
  const seconds = rawSeconds !== undefined && Number.isFinite(rawSeconds) && rawSeconds > 0 ? Math.min(600, Math.round(rawSeconds)) : 5;
  const intervalMs = seconds * 1000;

  const slide = (item: CarouselView) => {
    const alt = item.title === '' ? '轮播图' : item.title;
    const inner =
      item.url === '' ? (
        <img class="carousel-image" src={item.image} alt={alt} loading="lazy" />
      ) : (
        <a href={item.url} rel="noopener noreferrer">
          <img class="carousel-image" src={item.image} alt={alt} loading="lazy" />
        </a>
      );
    return <div class="carousel-slide">{inner}</div>;
  };

  return (
    <div
      class="carousel-block card mb-3"
      data-carousel="1"
      data-count={slides.length}
      data-interval={String(intervalMs)}
    >
      <div class="carousel-track" data-carousel-track="1">
        {slides.map(slide)}
      </div>
      {multiple ? (
        <>
          <button type="button" class="carousel-btn carousel-prev" data-carousel-prev="1" aria-label="上一张">
            ‹
          </button>
          <button type="button" class="carousel-btn carousel-next" data-carousel-next="1" aria-label="下一张">
            ›
          </button>
          <div class="carousel-dots" data-carousel-dots="1">
            {slides.map((item, index) => (
              <button
                type="button"
                class={`carousel-dot${index === 0 ? ' active' : ''}`}
                data-carousel-dot={index}
                aria-label={`第 ${index + 1} 张`}
              />
            ))}
          </div>
        </>
      ) : null}
      <noscript>
        <a href={first.url === '' ? '#' : first.url} rel="noopener noreferrer">
          <img class="carousel-image" src={first.image} alt={first.title === '' ? '轮播图' : first.title} />
        </a>
      </noscript>
    </div>
  );
};

/** 轮播/横幅共用的脚本入口（带版本戳） */
export const CAROUSEL_SCRIPT = assetUrl('/static/js/carousel.js');

/** 版块横幅的 alt 固定用版块名；此处导出便于视图直接调用 */
export function bannerAlt(banner: BannerView): string {
  return banner.title === '' ? '横幅' : banner.title;
}
