/**
 * 标签页 + 主题列表里的标签徽标。
 *
 * 标签名一律走 JSX 子节点（自动转义），链接只拼数字 tagid。
 */

import type { FC } from 'hono/jsx';
import type { TagRow, ThreadPage } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type NavForum, type SiteInfo } from './layout.js';
import { ThreadItem } from './home.js';
import type { LinkRow } from '../repo.js';
import { formatDate, highlightClass, tagPageUrl, tagUrl, threadUrl } from './utils.js';

/** 列表里每条主题最多展示的标签数，超出显示 `+N` */
export const TAG_CHIPS_MAX = 3;

export interface ThreadTagsProps {
  tags: readonly TagRow[];
  max?: number;
}

/** 标签徽标组（调用方保证 `tags` 非空） */
export const ThreadTags: FC<ThreadTagsProps> = (props) => {
  const max = props.max ?? TAG_CHIPS_MAX;
  const shown = props.tags.slice(0, max);
  const hidden = props.tags.length - shown.length;

  const styleOf = (tag: TagRow): string => {
    const style = tag.style ?? '';
    return style === '' ? 'badge-light border' : `badge-${style}`;
  };

  return (
    <span class="tags small">
      {shown.map((tag) => (
        <a class={`badge mr-1 ${styleOf(tag)}`} href={tagUrl(tag.tagid)}>
          {tag.name === '' ? `标签 ${tag.tagid}` : tag.name}
        </a>
      ))}
      {hidden > 0 ? <span class="badge badge-light border">{`+${hidden}`}</span> : null}
    </span>
  );
};

export interface TagPageProps {
  /** 当前登录用户（缺省=游客，导航显示登录） */
  user?: LayoutUser | undefined;
  /** 退出登录所需 CSRF token（已登录时传入） */
  csrfToken?: string | undefined;
  tag: TagRow;
  /** 标签所属版块（v1.0.14 标签按版块隔离；用于面包屑回版块、右侧版块信息卡） */
  forum?: { readonly fid: number; readonly name: string; readonly brief: string; readonly icon: string } | undefined;
  page: ThreadPage;
  /** tid → 标签（列表折叠展示用） */
  tagsByThread: ReadonlyMap<number, TagRow[]>;
  /** 标签所属版块的全部可见标签（右侧标签卡，v1.0.17 起标签页也保留右侧模块） */
  allTags?: readonly TagRow[] | undefined;
  /** 全站统计（右侧站点信息卡） */
  stats?: { readonly threads: number; readonly replies: number; readonly users: number } | undefined;
  headerLinks: readonly LinkRow[];
  /** 顶部导航的版块列表（全站一致） */
  navForums?: readonly NavForum[] | undefined;
  site: SiteInfo;
  highlight: HighlightStyle;
  /** 版块图标地址（v1.0.19，已按白名单校验，空 = 默认图标） */
  forumIconUrl?: string | undefined;
}

/** 空状态文案 */
export const TAG_EMPTY_TEXT = '该标签下还没有主题';

export const TagPage: FC<TagPageProps> = (props) => {
  const tagName = props.tag.name === '' ? `标签 ${props.tag.tagid}` : props.tag.name;
  const stats = props.stats ?? { threads: 0, replies: 0, users: 0 };
  const firstThread = props.page.threads[0];
  const allTags = props.allTags ?? [];

  return (
    <Layout
      title={`标签：${tagName}`}
      headerLinks={props.headerLinks}
      site={props.site}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
      {...(props.navForums === undefined ? {} : { navForums: props.navForums })}
    >
      <ol class="breadcrumb">
        <li class="breadcrumb-item">
          <a href="/">首页</a>
        </li>
        {props.forum === undefined ? null : (
          <li class="breadcrumb-item">
            <a href={`/f/${props.forum.fid}`}>{props.forum.name}</a>
          </li>
        )}
        <li class="breadcrumb-item active">{tagName}</li>
        <li class="ml-auto text-muted small">共 {props.page.total} 个主题</li>
      </ol>

      <div class="row">
        <div class="col-lg-9">
          <div class="card card-threadlist">
            <div class="card-header">
              <ul class="nav nav-tabs card-header-tabs">
                <li class="nav-item">
                  <a class="nav-link active" href={tagUrl(props.tag.tagid)}>
                    {tagName}
                  </a>
                </li>
              </ul>
            </div>
            <div class="card-body">
              {props.page.threads.length === 0 ? (
                <div class="p-4 text-center text-muted">{TAG_EMPTY_TEXT}</div>
              ) : (
                <ul class="list-unstyled threadlist mb-0">
                  {props.page.threads.map((thread) => (
                    <ThreadItem
                      thread={thread}
                      highlight={props.highlight}
                      tags={props.tagsByThread.get(thread.tid) ?? []}
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>

          {props.page.pageCount > 1 ? (
            <nav class="my-3">
              <ul class="pagination justify-content-center flex-wrap">
                {props.page.page > 1 ? (
                  <li class="page-item">
                    <a class="page-link" href={tagPageUrl(props.tag.tagid, props.page.page - 1)}>
                      上一页
                    </a>
                  </li>
                ) : null}
                <li class="page-item disabled">
                  <span class="page-link">
                    {props.page.page} / {props.page.pageCount}
                  </span>
                </li>
                {props.page.page < props.page.pageCount ? (
                  <li class="page-item">
                    <a class="page-link" href={tagPageUrl(props.tag.tagid, props.page.page + 1)}>
                      下一页
                    </a>
                  </li>
                ) : null}
              </ul>
            </nav>
          ) : null}
        </div>

        {/* 右侧模块（v1.0.17：标签页原先整列丢失，现与版块页保持一致） */}
        <div class="col-lg-3 d-none d-lg-block aside">
          <a
            class="btn btn-primary btn-block mb-3"
            href={props.forum === undefined ? '/thread-create' : `/thread-create?fid=${props.forum.fid}`}
          >
            发新帖
          </a>

          {/* 右侧上方：当前标签所属版块的信息（v1.0.19，对齐旧站：进入版块内的页面就看版块信息，
              不再显示全局站点信息）。无版块归属时（fid=0）回落站点信息卡。 */}
          {props.forum === undefined ? (
            <div class="card card-site-info">
              <div class="m-3">
                <h5 class="text-center">{props.site.name}</h5>
                {props.site.image === undefined || props.site.image === '' ? null : (
                  <div class="text-center mb-2">
                    <img class="site-intro-image" src={props.site.image} alt={props.site.name} />
                  </div>
                )}
                <div class="small line-height-3">
                  {props.site.description === '' ? null : <span>{props.site.description}</span>}
                </div>
              </div>
              <div class="card-footer p-2">
                <table class="w-100 small">
                  <tbody>
                    <tr align="center">
                      <td>
                        <span class="text-muted">主题数</span>
                        <br />
                        <b>{stats.threads}</b>
                      </td>
                      <td>
                        <span class="text-muted">帖子数</span>
                        <br />
                        <b>{stats.replies}</b>
                      </td>
                      <td>
                        <span class="text-muted">用户数</span>
                        <br />
                        <b>{stats.users}</b>
                      </td>
                      <td>
                        <span class="text-muted">在线</span>
                        <br />
                        <b>—</b>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div class="card card-forum-info" id="forum-info">
              <div class="card-body text-center">
                <img
                  class="forum-info-icon mb-2"
                  id="forum-info-icon"
                  src={props.forumIconUrl ?? '/static/img/forum.png'}
                  alt={props.forum.name}
                />
                <h5 class="forum-info-name" id="forum-info-name">
                  <a href={`/f/${props.forum.fid}`}>{props.forum.name}</a>
                </h5>
                {props.forum.brief === '' ? null : (
                  <div class="text-left line-height-2 small" id="forum-info-brief">
                    {props.forum.brief}
                  </div>
                )}
              </div>
              <div class="card-footer p-2">
                <a class="btn btn-sm btn-outline-primary btn-block" href={`/f/${props.forum.fid}`}>
                  进入版块
                </a>
              </div>
            </div>
          )}

          <div class="card">
            <div class="card-header">标签信息</div>
            <div class="card-body small">
              <div class="d-flex justify-content-between mb-1">
                <span class="text-muted">本标签主题</span>
                <span>{props.page.total}</span>
              </div>
              <div class="d-flex justify-content-between mb-1">
                <span class="text-muted">页码</span>
                <span>
                  {props.page.page} / {Math.max(1, props.page.pageCount)}
                </span>
              </div>
              <div class="d-flex justify-content-between">
                <span class="text-muted">更新</span>
                <span>{firstThread === undefined ? '—' : formatDate(firstThread.last_date)}</span>
              </div>
            </div>
          </div>

          {props.forum === undefined || allTags.length === 0 ? null : (
            <div class="card card-forum-tags">
              <div class="card-header">标签</div>
              <div class="card-body small forum-tag-box">
                <a href={`/f/${props.forum.fid}`} class="badge badge-light border">
                  全部
                </a>
                {allTags.map((tag) => {
                  const base = tag.style === undefined || tag.style === '' ? 'badge badge-light border' : `badge badge-${tag.style}`;
                  const cls = tag.tagid === props.tag.tagid ? `${base} active` : base;
                  return (
                    <a href={tagUrl(tag.tagid)} class={cls}>
                      {tag.name === '' ? `标签 ${tag.tagid}` : tag.name}
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
};
