/**
 * `GET /f/:fid`：版块主题列表（置顶优先、last_date 降序、20 条/页）。
 *
 * 阅读权限闸门 + 站点设置每请求现读；页码非 `^\d+$` → 404（铁律 7）。
 */

import type { Hono } from 'hono';
import { ensureCsrfToken } from '../session.js';
import { isSecureRequest } from '../admin/env.js';
import type { AppDatabase } from '../db.js';
import { countPosts, countThreads, countUsers, getForum, listThreads, loadTagsForThreads } from '../repo.js';
import { ForumPage } from '../views/forum.js';
import { htmlResponseOf } from '../app.js';
import { loadForumBanner } from '../banner.js';
import { listVisibleTagsByForum } from '../tags.js';
import {
  forumIconUrl,
  guardRead,
  loadHeaderLinks,
  loadHighlight,
  loadNavForums,
  loadSiteInfo,
  parseStrictPage,
  renderErrorPage,
  layoutUserOf,
  todayStartSeconds,
} from './shared.js';

export function registerForumRoutes(app: Hono, db: AppDatabase): void {
  app.get('/f/:fid', async (c) => {
    const denied = await guardRead(db, c);
    if (denied !== undefined) return denied;

    const fidRaw = c.req.param('fid');
    if (!/^\d+$/.test(fidRaw)) return renderErrorPage(c, db, 404, '版块不存在。');

    const fid = Number(fidRaw);
    const viewer = layoutUserOf(db, c);
    const forum = getForum(db, fid);
    if (forum === undefined) return renderErrorPage(c, db, 404, '版块不存在。');

    const page = parseStrictPage(c.req.query('page'));
    if (page === undefined) return renderErrorPage(c, db, 404, '页码无效。');

    const digestOnly = c.req.query('digest') === '1';
    const threadPage = listThreads(db, fid, page, { digestOnly });

    // 页码超出范围：回到最后一页，避免空白页
    const effective =
      threadPage.pageCount > 0 && page > threadPage.pageCount
        ? {
            ...threadPage,
            page: threadPage.pageCount,
            threads: listThreads(db, fid, threadPage.pageCount, { digestOnly }).threads,
          }
        : threadPage;

    const tagsByThread = loadTagsForThreads(
      db,
      effective.threads.map((thread) => thread.tid),
    );

    // 今日统计（旧站「今日帖子」「今日主题」）：只算本版块
    const since = todayStartSeconds();
    const todayRow = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM threads t WHERE t.fid = ? AND t.create_date >= ?) AS threads,
           (SELECT COUNT(*) FROM posts p JOIN threads t2 ON t2.tid = p.tid
             WHERE t2.fid = ? AND p.create_date >= ?) AS posts`,
      )
      .get(fid, since, fid, since) as { threads: number; posts: number } | undefined;

    return htmlResponseOf(c, 
      ForumPage({
        forum,
        ...(() => {
          const banner = loadForumBanner(db, fid);
          return banner === undefined ? {} : { banner };
        })(),
        page: effective,
        digestOnly,
        tagsByThread,
        allTags: listVisibleTagsByForum(db, fid),
        stats: {
          threads: countThreads(db),
          replies: countPosts(db),
          users: countUsers(db),
          todayThreads: todayRow?.threads ?? 0,
          todayPosts: todayRow?.posts ?? 0,
        },
        iconUrl: forumIconUrl(forum.icon),
        headerLinks: loadHeaderLinks(db),
        navForums: loadNavForums(db),
        site: loadSiteInfo(db),
        highlight: loadHighlight(db),
        user: viewer,
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      }),
    );
  });
}
