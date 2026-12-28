/**
 * 帖子详情页 —— 按 xiuno 线上帖页复刻。
 *
 * 主栏 `col-lg-9`：面包屑（首页图标）→ `.card.card-thread`（头像 + 标题 + 作者时间 + 浏览数 + 正文）
 * → `.card.card-postlist`（标题「最新回复 (N)」+ 回复列表）→ 返回按钮
 * 侧栏 `col-lg-3`：发新帖（待 TASK-006）+ 作者信息卡
 *
 * 铁律：正文只能来自 `listRenderedPosts()`（内部调用 `renderMessage`），
 * 这里用 `safeHtml()` 包装后注入，绝不自行拼接 HTML。
 */

import type { FC } from 'hono/jsx';
import type { LinkRow, RenderedPost, TagRow, ThreadDetailRow } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type NavForum, type SiteInfo } from './layout.js';
import { ThreadTags } from './tag.js';
import {
  formatDateTime,
  hlightInlineStyle,
  resolveHlight,
  safeHtml,
  digestIconClass,
  digestTitle,
  topIconClass,
  topTitle,
} from './utils.js';
import { avatarUrlOf } from '../avatar.js';
import { AttachList, AttachUploader } from './attach.js';
import { ModDialog, ThreadModManageButton, MOD_SCRIPT, POST_ACTIONS_SCRIPT } from './thread-mod-bar.js';

export interface ThreadPageProps {
  /** 当前登录用户（缺省=游客，导航显示登录） */
  user?: LayoutUser | undefined;
  /** 退出登录所需 CSRF token（已登录时传入） */
  csrfToken?: string | undefined;
  thread: ThreadDetailRow;
  posts: readonly RenderedPost[];
  /** 所属标签（空数组时不渲染标签区块） */
  tags: readonly TagRow[];
  headerLinks: readonly LinkRow[];
  site: SiteInfo;
  highlight: HighlightStyle;
  forumName: string;
  /** 顶部导航的版块列表（全站一致，缺省时至少带上当前版块） */
  navForums?: readonly NavForum[];
  /** 回帖校验失败时回显（可选） */
  replyError?: string | undefined;
  /** 回帖校验失败时保留的正文（可选） */
  replyMessage?: string | undefined;
  /** 附件上限文案（如 10 MB） */
  attachMaxText: string;
  /** 允许上传的扩展名 */
  attachExt: readonly string[];
  /** 操作成功 flash（如「已删除」；缺省不渲染） */
  notice?: string | undefined;
}

/** 楼主楼：`.card.card-thread > .card-body`，与旧站 thread.htm 一致 */
const FirstPost: FC<{
  thread: ThreadDetailRow;
  first: RenderedPost | undefined;
  highlight: HighlightStyle;
  canEdit: boolean;
  /** 管理员可删整条主题（v1.0.23：前台直接操作，对应旧站 thread.htm 的允许删除） */
  canDelete?: boolean | undefined;
  /** 表单 CSRF token（管理员删除表单用） */
  csrfToken?: string | undefined;
  /** 删除成功的 flash 文案 */
  notice?: string | undefined;
  /** 该主题的标签（显示在标题下方，v1.0.14） */
  tags: readonly TagRow[];
}> = (props) => {
  const { thread } = props;
  const author = thread.username === '' ? '匿名' : thread.username;
  const subject = thread.subject === '' ? `主题 ${thread.tid}` : thread.subject;
  const hlight = resolveHlight(thread.hlight, thread.hlight_bold, props.highlight.legacy);
  const hlightCss = props.highlight.enabled ? hlightInlineStyle(hlight.color, hlight.bold) : '';

  return (
    <div class="card card-thread">
      <div class="card-body">
        <div class="media">
          <a href="#" tabindex={-1}>
            <img class="avatar-3 mr-3" src={avatarUrlOf(thread.uid, thread.avatar)} alt="" />
          </a>
          <div class="media-body">
            <h4 class="break-all">
              {topIconClass(thread.top) === '' ? null : (
                <i class={`${topIconClass(thread.top)} mr-1`} title={topTitle(thread.top)} />
              )}
              {digestIconClass(thread.digest) === '' ? null : (
                <i class={`${digestIconClass(thread.digest)} mr-1`} title={digestTitle(thread.digest)} />
              )}
              <span class={hlightCss !== '' ? 'hl' : undefined} style={hlightCss !== '' ? hlightCss : undefined}>
                {subject}
              </span>
            </h4>
            {props.tags.length === 0 ? null : (
              <div class="thread-head-tags mb-1">
                <ThreadTags tags={props.tags} max={props.tags.length} />
              </div>
            )}
            <div class="d-flex justify-content-between small">
              <div>
                <span class="username">
                  <a href="#" class="text-muted font-weight-bold">
                    {author}
                  </a>
                </span>
                <span class="date text-grey ml-2">{formatDateTime(thread.create_date)}</span>
                <span class="text-grey ml-2">
                  <i class="icon-eye" /> {thread.views}
                </span>
              </div>
              <div>
                <span class="text-grey">
                  <i class="icon-comment-o" /> {thread.posts}
                </span>
                {props.canDelete === true ? (
                  <ThreadModManageButton
                    tid={thread.tid}
                    subject={subject}
                    digest={thread.digest}
                    top={thread.top}
                    hlight={thread.hlight}
                    bold={thread.hlight_bold === 1}
                    variant="button"
                  />
                ) : null}
                {props.canEdit ? (
                  <a class="btn btn-sm btn-outline-secondary ml-2" href={`/t/${thread.tid}/edit`}>
                    编辑
                  </a>
                ) : null}
                {props.canDelete === true ? (
                  <form method="post" action="/moderator/close" class="d-inline-block ml-2">
                    <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
                    <input type="hidden" name="tids" value={String(thread.tid)} />
                    <input type="hidden" name="closed" value={thread.closed !== 0 ? '0' : '1'} />
                    <input type="hidden" name="referer" value={`/t/${thread.tid}`} />
                    <button type="submit" class="btn btn-sm btn-outline-secondary">
                      {thread.closed !== 0 ? '打开主题' : '关闭主题'}
                    </button>
                  </form>
                ) : null}
                {props.canDelete === true ? (
                  <form
                    method="post"
                    action={`/t/${thread.tid}/delete`}
                    class="d-inline-block ml-2"
                    data-confirm="确定删除整条主题？主题下全部回复与附件会一并删除，且无法恢复。"
                  >
                    <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
                    <button type="submit" class="btn btn-sm btn-outline-danger">
                      删除主题
                    </button>
                  </form>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {props.notice === undefined || props.notice === '' ? null : (
          <div class="alert alert-info py-2 mb-2" role="status">
            {props.notice}
          </div>
        )}
        <hr />
        {/* 正文来自 renderMessage，已消毒并完成路径归一 */}
        <div class="message break-all" isfirst="1">
          {props.first === undefined ? '本帖暂无正文' : safeHtml(props.first.html)}
        </div>
        <AttachList files={props.first?.files ?? []} />
      </div>
    </div>
  );
};

/** 回帖列表：`.card.card-postlist`，与旧站 post_list 结构一致 */
const PostList: FC<{
  posts: readonly RenderedPost[];
  viewer?: LayoutUser | undefined;
  /** 表单 CSRF token（管理员删除回复表单用） */
  csrfToken?: string | undefined;
}> = (props) => {
  const replies = props.posts.filter((p) => !p.isfirst);

  return (
    <div class="card card-postlist">
      <div class="card-body">
        <div class="card-title">
          <div class="d-flex justify-content-between">
            <div>
              <b>最新回复</b> (<span class="posts">{replies.length}</span>)
            </div>
            <div />
          </div>
        </div>
        <ul class="list-unstyled postlist">
          {replies.map((post) => (
            <li class="media post" id={`p${post.pid}`} data-pid={post.pid}>
              <a href="#" tabindex={-1} class="ml-1 mt-1 mr-3">
                <img class="avatar-3" src={avatarUrlOf(post.uid, post.avatar)} alt="" />
              </a>
              <div class="media-body">
                <div class="d-flex justify-content-between small">
                  <div>
                    <span class="username">
                      <a href="#" class="text-muted font-weight-bold">
                        {post.username === '' ? '匿名' : post.username}
                      </a>
                    </span>
                    <span class="date text-grey ml-2">{formatDateTime(post.createDate)}</span>
                  </div>
                  <div class="text-muted small">
                    {props.viewer !== undefined && (props.viewer.isAdmin || props.viewer.uid === post.uid) ? (
                      <a class="mr-2" href={`/p/${post.pid}/edit`}>
                        编辑
                      </a>
                    ) : null}
                    {props.viewer !== undefined && props.viewer.isAdmin ? (
                      <form
                        method="post"
                        action={`/p/${post.pid}/delete`}
                        class="d-inline"
                        data-confirm="确定删除这条回复？删除后无法恢复。"
                      >
                        <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
                        <button type="submit" class="btn btn-link btn-sm p-0 mr-2 text-danger align-baseline">
                          删除
                        </button>
                      </form>
                    ) : null}
                    #{post.pid}
                  </div>
                </div>
                <div class="message break-all mt-2">{safeHtml(post.html)}</div>
                <AttachList files={post.files} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export const ThreadPage: FC<ThreadPageProps> = (props) => {
  const subject = props.thread.subject === '' ? `主题 ${props.thread.tid}` : props.thread.subject;
  const first = props.posts.find((p) => p.isfirst);
  const forumLabel = props.forumName === '' ? `版块 ${props.thread.fid}` : props.forumName;
  const canEditFirst =
    props.user !== undefined &&
    first !== undefined &&
    (props.user.isAdmin || props.user.uid === first.uid);
  const loginHref = `/login?next=${encodeURIComponent(`/t/${props.thread.tid}`)}`;

  return (
    <Layout
      title={subject}
      headerLinks={props.headerLinks}
      navForums={props.navForums ?? [{ fid: props.thread.fid, name: props.forumName }]}
      activeFid={props.thread.fid}
      // 帖子页 meta description 用帖子标题（TASK-005 A 节）
      site={{ ...props.site, description: subject }}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
      scripts={[
        '/static/js/codeblock.js',
        ...(props.user === undefined ? [] : ['/static/js/editor.js', '/static/js/attach.js']),
        // 管理员：删除主题 / 删除回复表单的二次确认（v1.0.23）+ 「管理」弹窗（v1.0.24）
        ...(props.user !== undefined && props.user.isAdmin ? [MOD_SCRIPT, POST_ACTIONS_SCRIPT] : []),
      ]}
    >
      <div class="row">
        <div class="col-lg-9 main">
          <ol class="breadcrumb d-none d-md-flex">
            <li class="breadcrumb-item">
              <a href="/" aria-label="首页">
                <i class="icon-home" />
              </a>
            </li>
            <li class="breadcrumb-item">
              <a href={`/f/${props.thread.fid}`}>{forumLabel}</a>
            </li>
            <li class="breadcrumb-item active">
              <a
                href={`/t/${props.thread.tid}`}
                title="返回主题第一页"
                class={props.highlight.enabled && hlightInlineStyle(props.thread.hlight, props.thread.hlight_bold === 1) !== '' ? 'hl' : undefined}
                style={
                  props.highlight.enabled
                    ? hlightInlineStyle(props.thread.hlight, props.thread.hlight_bold === 1) || undefined
                    : undefined
                }
              >
                {subject}
              </a>
            </li>
          </ol>

          <FirstPost
            thread={props.thread}
            first={first}
            highlight={props.highlight}
            canEdit={canEditFirst}
            canDelete={props.user !== undefined && props.user.isAdmin}
            csrfToken={props.csrfToken}
            notice={props.notice}
            tags={props.tags}
          />

          <PostList posts={props.posts} viewer={props.user} csrfToken={props.csrfToken} />

          <div class="card card-postlist mt-3" id="reply">
            <div class="card-body">
              <div class="card-title">
                <b>回复</b>
              </div>
              {props.thread.closed !== 0 ? (
                <div class="text-muted">本帖已关闭，无法回复。</div>
              ) : props.user === undefined ? (
                <div class="text-muted">
                  请先{' '}
                  <a href={loginHref} class="font-weight-bold">
                    登录
                  </a>{' '}
                  后回复。
                </div>
              ) : (
                <form method="post" action={`/t/${props.thread.tid}/reply`}>
                  <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
                  {props.replyError === undefined ? null : (
                    <div class="alert alert-danger" role="alert">
                      {props.replyError}
                    </div>
                  )}
                  <div class="form-group">
                    <textarea
                      class="form-control"
                      id="reply-message"
                      name="message"
                      rows={5}
                      required
                      data-editor="slim"
                    >
                      {props.replyMessage ?? ''}
                    </textarea>
                  </div>
                  <div class="form-group">
                    <AttachUploader maxSizeText={props.attachMaxText} allowExt={props.attachExt} />
                  </div>
                  <button type="submit" class="btn btn-primary">
                    回复
                  </button>
                </form>
              )}
            </div>
          </div>

          {props.tags.length === 0 ? null : (
            <div class="card mt-3">
              <div class="card-body small">
                <span class="text-muted mr-2">标签：</span>
                <ThreadTags tags={props.tags} max={props.tags.length} />
              </div>
            </div>
          )}

          <a role="button" class="btn btn-secondary btn-block xn-back col-lg-6 mx-auto mb-3" href={`/f/${props.thread.fid}`}>
            返回
          </a>
        </div>

        <div class="col-lg-3 d-none d-lg-block aside">
          <a class="btn btn-primary btn-block mb-3" href={`/thread-create?fid=${props.thread.fid}`}>
            发新帖
          </a>

          <div class="card card-user-info">
            <div class="m-3 text-center">
              <a href="#" tabindex={-1}>
                <img class="avatar-5" src={avatarUrlOf(props.thread.uid, props.thread.avatar)} alt="" />
              </a>
              <h5>
                <a href="#">{props.thread.username === '' ? '匿名' : props.thread.username}</a>
              </h5>
            </div>
            <div class="card-footer p-2">
              <table class="w-100 small">
                <tbody>
                  <tr align="center">
                    <td>
                      <span class="text-muted">浏览</span>
                      <br />
                      <b>{props.thread.views}</b>
                    </td>
                    <td>
                      <span class="text-muted">回复</span>
                      <br />
                      <b>{props.thread.posts}</b>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
      {props.user !== undefined && props.user.isAdmin ? (
        <ModDialog
          csrfToken={props.csrfToken}
          referer={`/t/${props.thread.tid}`}
          initial={{
            tid: props.thread.tid,
            subject,
            digest: props.thread.digest,
            top: props.thread.top,
            hlight: props.thread.hlight,
            bold: props.thread.hlight_bold === 1,
          }}
        />
      ) : null}
    </Layout>
  );
};
