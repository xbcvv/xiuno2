/**
 * 版块页 —— 按 xiuno 线上版块页复刻。
 *
 * 主栏 `col-lg-9`：面包屑（首页图标）→ 标签筛选行（`table.nav_tag_list`，A：全部 + 各标签）
 * → 主题列表卡（tabs 最新/精华）→ 分页
 * 侧栏 `col-lg-3`：发新帖按钮 + 站点统计卡
 */

import type { FC } from 'hono/jsx';
import type { ForumRow, LinkRow, TagRow, ThreadPage } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type NavForum, type SiteInfo } from './layout.js';
import { ThreadItem } from './home.js';
import { formatDate } from './utils.js';
import { BannerBlock } from './banner.js';
import type { BannerView } from '../banner.js';

export interface ForumPageProps {
  /** 当前登录用户（缺省=游客，导航显示登录） */
  user?: LayoutUser | undefined;
  scripts?: readonly string[] | undefined;
  /** 退出登录所需 CSRF token（已登录时传入） */
  csrfToken?: string | undefined;
  forum: ForumRow;
  page: ThreadPage;
  /** 是否精华筛选（对应 `?digest=1`） */
  digestOnly: boolean;
  /** tid → 标签（每条主题最多展示 3 个，超出 +N） */
  tagsByThread: ReadonlyMap<number, TagRow[]>;
  /** 全部标签，用于侧栏标签卡（放在「版块信息」下，v1.0.16 起不再占主栏顶部） */
  allTags: readonly TagRow[];
  stats: {
    readonly threads: number;
    readonly replies: number;
    readonly users: number;
    /** 今日新帖（v1.0.19，旧站「今日帖子」） */
    readonly todayPosts?: number;
    /** 今日新主题（v1.0.19，旧站「今日主题」） */
    readonly todayThreads?: number;
  };
  headerLinks: readonly LinkRow[];
  /** 顶部导航的版块列表（全站一致，缺省时至少带上当前版块） */
  navForums?: readonly NavForum[];
  site: SiteInfo;
  highlight: HighlightStyle;
  /** 版块横幅（未配图时不传，前端不显示） */
  banner?: BannerView | undefined;
  /** 版块图标地址（v1.0.19）：已按白名单校验，空 = 默认图标 */
  iconUrl: string;
}

/** 空状态文案 */
export const FORUM_EMPTY_TEXT = '本版块还没有主题';

const Pager: FC<{ fid: number; page: ThreadPage }> = (props) => {
  if (props.page.pageCount <= 1) return null;
  const url = (n: number): string => (n <= 1 ? `/f/${props.fid}` : `/f/${props.fid}?page=${n}`);
  return (
    <ul class="pagination justify-content-center flex-wrap mt-3">
      {props.page.page > 1 ? (
        <li class="page-item">
          <a class="page-link" href={url(props.page.page - 1)}>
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
          <a class="page-link" href={url(props.page.page + 1)}>
            下一页
          </a>
        </li>
      ) : null}
    </ul>
  );
};

export const ForumPage: FC<ForumPageProps> = (props) => {
  const name = props.forum.name === '' ? `版块 ${props.forum.fid}` : props.forum.name;

  return (
    <Layout
      title={name}
      headerLinks={props.headerLinks}
      navForums={props.navForums ?? [{ fid: props.forum.fid, name: props.forum.name }]}
      activeFid={props.forum.fid}
      site={props.site}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
      scripts={props.scripts ?? []}
    >
      <div class="row">
        <div class="col-lg-9 main">
          <BannerBlock banner={props.banner} />
          <ol class="breadcrumb d-none d-md-flex">
            <li class="breadcrumb-item">
              <a href="/" aria-label="首页">
                <i class="icon-home" />
              </a>
            </li>
            <li class="breadcrumb-item active">
              <a href={`/f/${props.forum.fid}`}>{name}</a>
            </li>
          </ol>

          <div class="card card-threadlist">
            <div class="card-header d-flex justify-content-between">
              <ul class="nav nav-tabs card-header-tabs">
                <li class="nav-item">
                  <a class={`nav-link${props.digestOnly ? '' : ' active'}`} href={`/f/${props.forum.fid}`}>
                    最新
                  </a>
                </li>
                <li class="nav-item">
                  <a
                    class={`nav-link${props.digestOnly ? ' active' : ''}`}
                    href={`/f/${props.forum.fid}?digest=1`}
                  >
                    <i class="icon-diamond" /> 精华
                  </a>
                </li>
              </ul>
            </div>
            <div class="card-body">
              {props.page.threads.length === 0 ? (
                <div class="p-4 text-center text-muted">{FORUM_EMPTY_TEXT}</div>
              ) : (
                <>
                  <ul class="list-unstyled threadlist mb-0">
                    {props.page.threads.map((thread) => (
                      <ThreadItem
                        thread={thread}
                        highlight={props.highlight}
                        tags={props.tagsByThread.get(thread.tid) ?? []}
                      />
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>

          <Pager fid={props.forum.fid} page={props.page} />
        </div>

        <div class="col-lg-3 d-none d-lg-block aside">
          <a class="btn btn-primary btn-block mb-3" href={`/thread-create?fid=${props.forum.fid}`}>
            发新帖
          </a>

          {/* 版块信息卡（v1.0.19：逐项对齐旧站 forum.htm 侧栏 —— 图标 + 版块名 + 简介 +
              主题数 / 今日帖子 / 今日主题；页内定位信息（页码、更新）接在下面） */}
          <div class="card card-forum-info" id="forum-info">
            <div class="card-body text-center">
              <img class="forum-info-icon mb-2" id="forum-info-icon" src={props.iconUrl} alt={name} />
              <h5 class="forum-info-name" id="forum-info-name">
                {name}
              </h5>
              {props.forum.brief === '' ? null : (
                <div class="text-left line-height-2 small" id="forum-info-brief">
                  {props.forum.brief}
                </div>
              )}
            </div>
            <div class="card-footer p-2">
              <table class="w-100 small">
                <tbody>
                  <tr align="center">
                    <td>
                      <span class="text-muted">主题数</span>
                      <br />
                      <b>{props.page.total}</b>
                    </td>
                    <td>
                      <span class="text-muted">今日帖子</span>
                      <br />
                      <b>{props.stats.todayPosts ?? 0}</b>
                    </td>
                    <td>
                      <span class="text-muted">今日主题</span>
                      <br />
                      <b>{props.stats.todayThreads ?? 0}</b>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="card-body small border-top">
              <div class="d-flex justify-content-between mb-1">
                <span class="text-muted">页码</span>
                <span>
                  {props.page.page} / {Math.max(1, props.page.pageCount)}
                </span>
              </div>
              <div class="d-flex justify-content-between">
                <span class="text-muted">更新</span>
                <span>{props.page.threads[0] === undefined ? '—' : formatDate(props.page.threads[0].last_date)}</span>
              </div>
            </div>
          </div>

          {/* 标签筛选卡（v1.0.16：从主栏顶部移到侧栏「版块信息」下，悬停提示可滚动看全） */}
          {props.allTags.length === 0 ? null : (
            <div class="card card-forum-tags">
              <div class="card-header">标签</div>
              <div class="card-body small forum-tag-box">
                <a href={`/f/${props.forum.fid}`} class="badge badge-light border active">
                  全部
                </a>
                {props.allTags.map((tag) => (
                  <a
                    href={`/tag/${tag.tagid}`}
                    class={tag.style === undefined || tag.style === '' ? 'badge badge-light border' : `badge badge-${tag.style}`}
                  >
                    {tag.name === '' ? `标签 ${tag.tagid}` : tag.name}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
};
