/**
 * `GET /t/:tid`：楼主帖 + 回复 + 所属标签。
 *
 * 正文渲染统一走 `listRenderedPosts()`（内部调用 `renderMessage`），路由不拼 HTML。
 */

import type { Context, Hono } from 'hono';
import { ensureCsrfToken } from '../session.js';
import { isSecureRequest } from '../admin/env.js';
import type { AppDatabase } from '../db.js';
import { getForum, getThread, listRenderedPosts, loadThreadTags, type ThreadDetailRow } from '../repo.js';
import { ThreadPage } from '../views/thread.js';
import { htmlResponseOf } from '../app.js';
import {
  guardRead,
  loadHeaderLinks,
  loadHighlight,
  loadNavForums,
  loadSiteInfo,
  renderErrorPage,
  layoutUserOf,
} from './shared.js';
import { allowExtList, attachMaxBytes, formatSize } from '../attach.js';
import { noticeText } from './shared.js';

export interface RenderThreadOptions {
  readonly replyError?: string;
  readonly replyMessage?: string;
  readonly status?: number;
  /** 操作成功 flash（如「已删除。」；来自 `?notice=` 白名单） */
  readonly notice?: string | undefined;
}

/** 渲染主题页（GET 与回帖校验失败回显共用） */
export function renderThreadPage(
  c: Context,
  db: AppDatabase,
  thread: ThreadDetailRow,
  options: RenderThreadOptions = {},
): Response {
  const posts = listRenderedPosts(db, thread.tid);
  const tags = loadThreadTags(db, thread.tid);

  return htmlResponseOf(
    c,
    ThreadPage({
      thread,
      posts,
      tags,
      forumName: getForum(db, thread.fid)?.name ?? '',
      headerLinks: loadHeaderLinks(db),
      navForums: loadNavForums(db),
      site: loadSiteInfo(db),
      highlight: loadHighlight(db),
      user: layoutUserOf(db, c),
      csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      replyError: options.replyError,
      replyMessage: options.replyMessage,
      attachMaxText: formatSize(attachMaxBytes(db)),
      attachExt: allowExtList(db),
      notice: options.notice,
    }),
    options.status ?? 200,
  );
}

export function registerThreadRoutes(app: Hono, db: AppDatabase): void {
  app.get('/t/:tid', async (c) => {
    const denied = await guardRead(db, c);
    if (denied !== undefined) return denied;

    const tidRaw = c.req.param('tid');
    if (!/^\d+$/.test(tidRaw)) return renderErrorPage(c, db, 404, '主题不存在。');

    const tid = Number(tidRaw);
    const thread = getThread(db, tid);
    if (thread === undefined) return renderErrorPage(c, db, 404, '主题不存在或已被删除。');

    return renderThreadPage(c, db, thread, { notice: noticeText(c.req.query('notice')) });
  });
}
