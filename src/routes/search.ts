/**
 * `GET /search?q=<词>&page=N`：标题或正文包含关键词，按 last_date 降序分页 20。
 *
 * 铁律：
 * - `LIKE` 一律参数绑定，`%` `_` `\` 转义后配 `ESCAPE '\'`；
 * - 关键词裁剪到 50 字符；
 * - 页码非 `^\d+$` 或 <1 → 404；
 * - 结果页高亮只走 JSX 分段渲染，不拼 HTML 字符串。
 */

import type { Hono } from 'hono';
import { ensureCsrfToken } from '../session.js';
import { isSecureRequest } from '../admin/env.js';
import type { AppDatabase } from '../db.js';
import { loadTagsForThreads, SEARCH_KEYWORD_MAX, SEARCH_PAGE_SIZE, searchThreads, type ThreadPage } from '../repo.js';
import { SearchPage } from '../views/search.js';
import { htmlResponseOf } from '../app.js';
import { guardRead, loadHeaderLinks, loadHighlight, loadSiteInfo, parseStrictPage, renderErrorPage, layoutUserOf } from './shared.js';

/** 未搜索时的空结果 */
function emptyPage(): ThreadPage {
  return { threads: [], total: 0, page: 1, pageCount: 0, pageSize: SEARCH_PAGE_SIZE };
}

/** 关键词裁剪：去首尾空白 + 截断到 50 字符（按码点截断，避免切裂代理对） */
export function normalizeKeyword(raw: string | undefined): string {
  if (raw === undefined) return '';
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const codePoints = Array.from(trimmed);
  return codePoints.length > SEARCH_KEYWORD_MAX ? codePoints.slice(0, SEARCH_KEYWORD_MAX).join('') : trimmed;
}

export function registerSearchRoutes(app: Hono, db: AppDatabase): void {
  app.get('/search', async (c) => {
    const denied = await guardRead(db, c);
    if (denied !== undefined) return denied;

    const requested = parseStrictPage(c.req.query('page'));
    if (requested === undefined) return renderErrorPage(c, db, 404, '页码无效。');

    const keyword = normalizeKeyword(c.req.query('q'));
    let page = keyword === '' ? emptyPage() : searchThreads(db, keyword, requested);

    if (page.pageCount > 0 && requested > page.pageCount) {
      page = searchThreads(db, keyword, page.pageCount);
    }

    const tagsByThread = loadTagsForThreads(
      db,
      page.threads.map((thread) => thread.tid),
    );

    return htmlResponseOf(c, 
      SearchPage({
        keyword,
        page,
        tagsByThread,
        headerLinks: loadHeaderLinks(db),
        site: loadSiteInfo(db),
        highlight: loadHighlight(db),
        user: layoutUserOf(db, c),
        csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      }),
    );
  });
}
