/**
 * 搜索结果页。
 *
 * 高亮只针对标题：关键词与标题先切分成片段，命中片段用 `<mark>` 包起来。
 * 片段一律作为 JSX 子节点输出（自动转义），**不拼接任何 HTML 字符串**。
 */

import type { FC } from 'hono/jsx';
import type { LinkRow, TagRow, ThreadPage } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type SiteInfo } from './layout.js';
import { ThreadItem } from './home.js';
import { ThreadTags } from './tag.js';
import { highlightClass, searchPageUrl, splitHighlight, threadUrl, formatDate } from './utils.js';

export interface SearchPageProps {
  /** 当前登录用户（缺省=游客，导航显示登录） */
  user?: LayoutUser | undefined;
  /** 退出登录所需 CSRF token（已登录时传入） */
  csrfToken?: string | undefined;
  /** 已裁剪（≤50 字符）并去首尾空白的关键词；空串表示未搜索 */
  keyword: string;
  page: ThreadPage;
  /** tid → 标签（结果列表同样展示标签，最多 3 个） */
  tagsByThread: ReadonlyMap<number, TagRow[]>;
  headerLinks: readonly LinkRow[];
  site: SiteInfo;
  highlight: HighlightStyle;
}

/** 未输入关键词时的提示 */
export const SEARCH_HINT_TEXT = '输入关键词后开始搜索（标题与正文）';

/** 无结果文案 */
export const SEARCH_EMPTY_TEXT = '没有找到相关内容';

/** 标题高亮渲染：命中片段包 `<mark>` */
export const SearchTitle: FC<{ subject: string; keyword: string }> = (props) => (
  <>
    {splitHighlight(props.subject, props.keyword).map((segment) =>
      segment.hit ? <mark>{segment.text}</mark> : <>{segment.text}</>,
    )}
  </>
);

export const SearchPage: FC<SearchPageProps> = (props) => {
  const searching = props.keyword !== '';

  return (
    <Layout
      title={searching ? `搜索：${props.keyword}` : '搜索'}
      headerLinks={props.headerLinks}
      site={props.site}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
    >
      <ol class="breadcrumb">
        <li class="breadcrumb-item"><a href="/">首页</a></li>
        <li class="breadcrumb-item active">搜索</li>
      </ol>

      <div class="card">
        <div class="card-body">
          <form class="form-inline" method="get" action="/search">
            <input class="form-control mr-2" type="search" name="q" value={props.keyword} maxlength={50} placeholder="输入关键词" />
            <button class="btn btn-primary" type="submit">搜索</button>
          </form>
          {searching ? (
            <p class="text-muted small mb-0 mt-2">
              关键词「{props.keyword}」共 {props.page.total} 条结果
            </p>
          ) : (
            <p class="text-muted small mb-0 mt-2">{SEARCH_HINT_TEXT}</p>
          )}
        </div>
      </div>

      <div class="card card-threadlist">
        <div class="card-body">
        {!searching ? null : props.page.threads.length === 0 ? (
          <div class="p-4 text-center text-muted">{SEARCH_EMPTY_TEXT}</div>
        ) : (
          <ul class="list-unstyled threadlist mb-0">
            {props.page.threads.map((thread) => (
              <ThreadItem
                thread={thread}
                highlight={props.highlight}
                tags={props.tagsByThread.get(thread.tid) ?? []}
                title={
                  <SearchTitle
                    subject={thread.subject === '' ? `主题 ${thread.tid}` : thread.subject}
                    keyword={props.keyword}
                  />
                }
              />
            ))}
          </ul>
        )}
        </div>
      </div>

      {searching && props.page.pageCount > 1 ? (
        <nav class="my-3">
          <ul class="pagination justify-content-center flex-wrap">
            {props.page.page > 1 ? (
              <li class="page-item"><a class="page-link" href={searchPageUrl(props.keyword, props.page.page - 1)}>上一页</a></li>
            ) : null}
            <li class="page-item disabled"><span class="page-link">{props.page.page} / {props.page.pageCount}</span></li>
            {props.page.page < props.page.pageCount ? (
              <li class="page-item"><a class="page-link" href={searchPageUrl(props.keyword, props.page.page + 1)}>下一页</a></li>
            ) : null}
          </ul>
        </nav>
      ) : null}
    </Layout>
  );
};
