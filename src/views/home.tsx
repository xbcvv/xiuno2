/**
 * 首页 —— 按 xiuno 线上首页（A8C5 图标列表 + 主题列表 + 侧栏）逐块复刻。
 *
 * 主栏 `col-lg-9`：
 * 1. 图标墙分组：`.icolist-cat-container` + `.icolist-cat-title` + `.card.icolist`，
 *    每项 `.icolistson`（图标 4.5rem、下方标题 h5）
 * 2. 主题列表：`.card.card-threadlist`，表头 tabs 最新/精华，列表项 `.media.thread`
 * 3. 分页
 *
 * 侧栏 `col-lg-3`：发新帖按钮、站点简介卡（主题数/帖子数/用户数/在线）、搜索框。
 */

import type { Child, FC } from 'hono/jsx';
import type { HomeData, TagRow, ThreadPage, ThreadListRow } from '../repo.js';
import type { GodReply } from '../godreply.js';
import { Layout, type HighlightStyle, type LayoutUser, type SiteInfo } from './layout.js';
import { ThreadTags } from './tag.js';
import { BannerBlock, CarouselBlock, CAROUSEL_SCRIPT } from './banner.js';
import { assetUrl } from './asset-version.js';
import type { BannerView } from '../banner.js';
import type { CarouselView } from '../carousel.js';
import { formatDate, hlightInlineStyle, resolveHlight, iconUrl, linkTarget, safeLinkUrl, threadUrl, digestIconClass, digestTitle, topIconClass, topTitle } from './utils.js';

/** 首页侧栏统计 */
export interface HomeStats {
  readonly threads: number;
  readonly replies: number;
  readonly users: number;
}

export interface HomePageProps {
  /** 当前登录用户（缺省=游客，导航显示登录） */
  user?: LayoutUser | undefined;
  /** 退出登录所需 CSRF token（已登录时传入） */
  csrfToken?: string | undefined;
  data: HomeData;
  /** 全站主题列表（分页 20；`digestOnly` 时为精华夏表） */
  threads: ThreadPage;
  digestOnly: boolean;
  stats: HomeStats;
  /** fid → 版块名，用于列表项前的 `[版块]` 前缀 */
  forumNames: ReadonlyMap<number, string>;
  site: SiteInfo;
  highlight: HighlightStyle;
  /** 神回复（后台填了 API Key 才会传入；失败时 content 为固定提示） */
  godreply?: GodReply | undefined;
  /** 首页横幅（未配图时不传，前端不显示） */
  banner?: BannerView | undefined;
  /** 首页轮播（未配图时为空数组，前端不显示） */
  carousels?: readonly CarouselView[] | undefined;
  /** 轮播自动切换间隔（秒），后台「轮播与横幅」设置项可改，默认 5 */
  carouselInterval?: number | undefined;
  /** 管理员 = 前台版主模式（勾选 + 精华 / 置顶 / 删除，v1.0.23） */
  /** 版主操作后的 flash 文案（如「已删除。」；缺省不渲染） */
}

/** 空状态文案（测试会断言这段文字） */
export const HOME_EMPTY_TEXT = '还没有任何内容';

/** 友情链接区块标题 */
export const FRIENDLINK_TITLE = '友情链接';

/** 版块页/首页共用的主题列表项（结构对齐旧站 thread_list.inc.htm） */
export const ThreadItem: FC<{
  thread: ThreadListRow;
  highlight: HighlightStyle;
  tags?: readonly TagRow[];
  forumName?: string | undefined;
  /** 自定义标题内容（搜索页高亮关键词用）；缺省时渲染纯文本标题 */
  title?: Child;
  /**
   * 版主模式（v1.0.23）：列表项前显示勾选框，`name="tids"`，
   * 供页面顶部的「精华 / 置顶 / 删除」批量表单提交（旧站 thread_list_mod.inc.htm 同款）。
   */
  /** 列宽列：紧跟在勾选框后的列宽占位（与旧站 `d-none threadlist` 一致，本项目不用表格） */
}> = (props) => {
  const subject = props.thread.subject === '' ? `主题 ${props.thread.tid}` : props.thread.subject;
  const topClass = topIconClass(props.thread.top);
  const digestClass = digestIconClass(props.thread.digest);
  // 高亮解析：新数据存颜色；旧库遗留的档位数字（'1'–'5'）按 highlight.conf 取色与字重（见 resolveHlight）
  const hlight = resolveHlight(props.thread.hlight, props.thread.hlight_bold, props.highlight.legacy);
  const ownColor = props.highlight.enabled ? hlightInlineStyle(hlight.color, hlight.bold) : '';
  const subjectClass = ownColor !== '' ? 'hl' : undefined;
  return (
    <li class="media thread tap" data-tid={props.thread.tid} data-href={threadUrl(props.thread.tid)}>
      <a href={threadUrl(props.thread.tid)} tabindex={-1} class="ml-1 mt-1 mr-3">
        <img class="avatar-3" src="/static/img/avatar.png" alt="" />
      </a>
      <div class="media-body">
        <div class="subject break-all">
          {/* 置顶：1 版块置顶（icon-top-1）/ 3 全局置顶（icon-top-3），与旧站 thread_list.inc.htm 一致 */}
          {topClass === '' ? null : <i class={topClass} title={topTitle(props.thread.top)} />}
          {/* 精华：0 不显示，1–3 级各有配色（旧站 xn_digest） */}
          {digestClass === '' ? null : <i class={digestClass} title={digestTitle(props.thread.digest)} />}
          {props.forumName === undefined || props.forumName === '' ? null : (
            <a
              href={`/f/${props.thread.fid}`}
              target="_blank"
              title={props.forumName}
              class="text-grey haya-post-info-home-thread-forum"
            >
              {`[${props.forumName}]`}
            </a>
          )}
          <a
            class={subjectClass}
            style={ownColor !== '' ? ownColor : undefined}
            href={threadUrl(props.thread.tid)}
          >
            {props.title === undefined ? subject : props.title}
          </a>
          {props.thread.closed === 1 ? <span class="badge badge-secondary thread-closed-badge">已关闭</span> : null}
          {(props.tags ?? []).slice(0, 3).map((tag) => (
            <a class="badge badge-pill badge-secondary" href={`/tag/${tag.tagid}`}>
              {tag.name}
            </a>
          ))}
          {(props.tags ?? []).length > 3 ? <span class="text-muted small">{`+${(props.tags ?? []).length - 3}`}</span> : null}
        </div>
        <div class="d-flex justify-content-between small mt-1">
          <div>
            <span class="username text-grey mr-1">{props.thread.username === '' ? '匿名' : props.thread.username}</span>
            <span class="date text-grey">{formatDate(props.thread.last_date)}</span>
          </div>
          <div class="text-muted small">
            <span class="ml-2">
              <i class="icon-comment-o" /> {props.thread.posts}
            </span>
            <span class="ml-2">
              <i class="icon-eye" /> {props.thread.views}
            </span>
          </div>
        </div>
      </div>
    </li>
  );
};

/** 图标墙分组（旧站 A8C5 插件结构） */
const IconSections: FC<{ data: HomeData }> = (props) => {
  if (props.data.iconGroups.length === 0) return null;
  return (
    <>
      {props.data.iconGroups.map((group) => (
        <div class="icolist-cat-container">
          {group.title === '' ? null : <div class="icolist-cat-title">{group.title}</div>}
          <div class="card icolist">
            {group.links.map((link) => (
              <div class="icolistson">
                <div class="m-3 text-center">
                  <a
                    href={safeLinkUrl(link.url)}
                    target={linkTarget(link.target)}
                    rel="noopener noreferrer"
                    title={link.title}
                  >
                    {link.icon.trim() === '' ? (
                      <span class="icolist-placeholder" aria-hidden="true">
                        <i class="icon-link" />
                      </span>
                    ) : (
                      <img src={iconUrl(link.icon)} alt="" loading="lazy" />
                    )}
                  </a>
                  <h5>
                    <a href={safeLinkUrl(link.url)} target={linkTarget(link.target)} rel="noopener noreferrer">
                      {link.title}
                    </a>
                  </h5>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
};

/** 分页（首页 `?page=` / 精华 `?digest=1&page=`） */
const Pager: FC<{ page: ThreadPage; digestOnly: boolean }> = (props) => {
  if (props.page.pageCount <= 1) return null;
  const url = (n: number): string => {
    const params: string[] = [];
    if (props.digestOnly) params.push('digest=1');
    if (n > 1) params.push(`page=${n}`);
    return params.length === 0 ? '/' : `/?${params.join('&')}`;
  };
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

export const HomePage: FC<HomePageProps> = (props) => (
  <Layout
    title=""
    headerLinks={props.data.headerLinks}
    navForums={props.data.forums.map((f) => ({ fid: f.fid, name: f.name }))}
    activeFid={0}
    site={props.site}
    highlight={props.highlight}
    user={props.user}
    csrfToken={props.csrfToken}
    scripts={[
    ...(props.carousels === undefined || props.carousels.length === 0 ? [] : [CAROUSEL_SCRIPT]),
  ]}
  >
    {props.banner === undefined ? null : (
      <div class="row">
        <div class="col-12">
          <BannerBlock banner={props.banner} />
        </div>
      </div>
    )}
    <div class="row">
      <div class="col-lg-9 main">
        <CarouselBlock items={props.carousels ?? []} intervalSeconds={props.carouselInterval} />
        <IconSections data={props.data} />

        <div class="card card-threadlist">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs">
              <li class="nav-item">
                <a class={`nav-link${props.digestOnly ? '' : ' active'}`} href="/">
                  最新
                </a>
              </li>
              <li class="nav-item">
                <a class={`nav-link${props.digestOnly ? ' active' : ''}`} href="/?digest=1">
                  <i class="icon-diamond" /> 精华
                </a>
              </li>
            </ul>
          </div>
          <div class="card-body">
            {props.threads.threads.length === 0 ? (
              <div class="p-4 text-center text-muted">{HOME_EMPTY_TEXT}</div>
            ) : (
              <>
                <ul class="list-unstyled threadlist mb-0">
                  {props.threads.threads.map((thread) => (
                    <ThreadItem
                      thread={thread}
                      highlight={props.highlight}
                      forumName={props.forumNames.get(thread.fid)}
                    />
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>

        <Pager page={props.threads} digestOnly={props.digestOnly} />
      </div>

      <div class="col-lg-3 d-none d-lg-block aside">
        <a class="btn btn-primary btn-block mb-3" href="/thread-create">
          发新帖
        </a>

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
                    <b>{props.stats.threads}</b>
                  </td>
                  <td>
                    <span class="text-muted">帖子数</span>
                    <br />
                    <b>{props.stats.replies}</b>
                  </td>
                  <td>
                    <span class="text-muted">用户数</span>
                    <br />
                    <b>{props.stats.users}</b>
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

        {props.godreply === undefined ? null : (
          <div class="card">
            <div class="card-header">神回复</div>
            <div class="card-body">
              {props.godreply.title === '' ? null : <h6 class="mb-2">{props.godreply.title}</h6>}
              <div class="small line-height-3">{props.godreply.content}</div>
            </div>
          </div>
        )}

        <div class="form-group">
          <form action="/search" method="get">
            <div class="input-group mb-3">
              <input type="text" class="form-control" placeholder="关键词" name="q" maxlength={50} />
              <div class="input-group-append">
                <button class="btn btn-primary" type="submit">
                  搜索
                </button>
              </div>
            </div>
          </form>
        </div>

        {props.data.friendlinks.length === 0 ? null : (
          <div class="card">
            <div class="card-header">{FRIENDLINK_TITLE}</div>
            <div class="card-body">
              {props.data.friendlinks.map((link) => (
                <a
                  class="d-inline-block mr-3 mb-1 small"
                  href={safeLinkUrl(link.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {link.name === '' ? link.url : link.name}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  </Layout>
);
