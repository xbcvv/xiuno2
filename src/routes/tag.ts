/**
 * `GET /tag/:tagid`：标签下的主题列表（20 条/页）。
 *
 * 页码非 `^\d+$` 或小于 1 一律 404；排序写死在 repo 层。
 */

import type { Hono } from 'hono';
import { ensureCsrfToken } from '../session.js';
import { isSecureRequest } from '../admin/env.js';
import type { AppDatabase } from '../db.js';
import { countPosts, countThreads, countUsers, getForum, getTag, listThreadsByTag, loadTagsForThreads } from '../repo.js';
import { listVisibleTagsByForum } from '../tags.js';
import { TagPage } from '../views/tag.js';
import { htmlResponseOf } from '../app.js';
import {
  guardRead,
  loadHeaderLinks,
  loadHighlight,
  loadNavForums,
  loadSiteInfo,
  parseStrictPage,
  renderErrorPage,
  layoutUserOf,
  forumIconUrl,
} from './shared.js';

export function registerTagRoutes(app: Hono, db: AppDatabase): void {
  app.get('/tag/:tagid', async (c) => {
    const denied = await guardRead(db, c);
    if (denied !== undefined) return denied;

    const tagidRaw = c.req.param('tagid');
    if (!/^\d+$/.test(tagidRaw)) return renderErrorPage(c, db, 404, '标签不存在。');

    const tag = getTag(db, Number(tagidRaw));
    if (tag === undefined) return renderErrorPage(c, db, 404, '标签不存在。');

    const requested = parseStrictPage(c.req.query('page'));
    if (requested === undefined) return renderErrorPage(c, db, 404, '页码无效。');

    let page = listThreadsByTag(db, tag.tagid, requested);
    // 页码超出范围：回到最后一页，避免空白页
    if (page.pageCount > 0 && requested > page.pageCount) {
      page = listThreadsByTag(db, tag.tagid, page.pageCount);
    }

    const tagsByThread = loadTagsForThreads(
      db,
      page.threads.map((thread) => thread.tid),
    );
    const forum = tag.fid > 0 ? getForum(db, tag.fid) : undefined;

    return htmlResponseOf(c, 
      TagPage({
        tag,
        ...(forum === undefined
          ? {}
          : { forum: { fid: forum.fid, name: forum.name, brief: forum.brief, icon: forum.icon } }),
        ...(forum === undefined ? {} : { forumIconUrl: forumIconUrl(forum.icon) }),
        page,
        tagsByThread,
        allTags: forum === undefined ? [] : listVisibleTagsByForum(db, forum.fid),
        stats: { threads: countThreads(db), replies: countPosts(db), users: countUsers(db) },
        navForums: loadNavForums(db),
        headerLinks: loadHeaderLinks(db),
        site: loadSiteInfo(db),
        highlight: loadHighlight(db),
        user: layoutUserOf(db, c),
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      }),
    );
  });
}
