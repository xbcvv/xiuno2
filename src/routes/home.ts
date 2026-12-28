/**
 * `GET /`：全站最新主题 / 精华 + 侧栏（站点统计 / 图标墙 / 搜索 / 友链）。
 *
 * 页面结构对齐旧站线上首页：图标墙分组在主栏，主题列表在其下，侧栏放统计与搜索。
 * 站点信息与高亮样式每次请求从设置现读（改后台 → 刷新即生效，无缓存）。
 */

import type { Hono } from 'hono';
import { ensureCsrfToken } from '../session.js';
import { isSecureRequest } from '../admin/env.js';
import { htmlResponseOf } from '../app.js';
import type { AppDatabase } from '../db.js';
import { countPosts, countThreads, countUsers, listLatestThreads, loadHomeData, PAGE_SIZE } from '../repo.js';
import { HomePage } from '../views/home.js';
import { loadGodReply } from '../godreply.js';
import { listCarouselsForFront, readCarouselInterval } from '../carousel.js';
import { loadHomeBanner } from '../banner.js';
import { guardRead, loadHighlight, loadSiteInfo, layoutUserOf } from './shared.js';

/** 解析 `?page=`；非法值一律当第 1 页 */
function parsePage(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

export function registerHomeRoutes(app: Hono, db: AppDatabase): void {
  app.get('/', async (c) => {
    const denied = await guardRead(db, c);
    if (denied !== undefined) return denied;

    const viewer = layoutUserOf(db, c);
    const data = loadHomeData(db);
    const digestOnly = c.req.query('digest') === '1';
    const forumNames = new Map<number, string>(data.forums.map((f) => [f.fid, f.name]));

    const godreply = await loadGodReply(db);
    const banner = loadHomeBanner(db);
    const carousels = listCarouselsForFront(db);

    return htmlResponseOf(c, 
      HomePage({
        data,
        ...(godreply === null ? {} : { godreply }),
        ...(banner === undefined ? {} : { banner }),
        carousels,
        carouselInterval: readCarouselInterval(db),
        threads: listLatestThreads(db, parsePage(c.req.query('page')), { digestOnly }),
        digestOnly,
        stats: {
          threads: countThreads(db),
          replies: countPosts(db),
          users: countUsers(db),
        },
        forumNames,
        site: loadSiteInfo(db),
        highlight: loadHighlight(db),
        user: viewer,
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      }),
    );
  });
}

// PAGE_SIZE 由 repo 统一导出，视图层只做展示，不在路由里重复定义分页大小
void PAGE_SIZE;
