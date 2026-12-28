/**
 * 用户侧写操作路由：发新帖、回帖、编辑主题/回复。
 *
 * 所有写操作都要求登录 + CSRF；权限与校验集中在 post-write.ts。
 * 正文渲染仍统一走 `renderThreadPage` → `listRenderedPosts` → `renderMessage`。
 */

import type { Context, Hono } from 'hono';
import { htmlResponseOf } from '../app.js';
import type { AppDatabase } from '../db.js';
import { ipToInt } from '../admin/accounts.js';
import { isSecureRequest } from '../admin/env.js';
import { makeRequireCsrf, readForm } from '../middleware.js';
import { saveAttachImage, UPLOAD_IMAGE_MAX_BYTES } from '../upload-image.js';
import {
  allowExtList,
  attachAbsolutePath,
  attachMaxBytes,
  bindAttaches,
  formatSize,
  getAttach,
  increaseDownloads,
  listAttachesByPid,
  parseAids,
  saveAttach,
} from '../attach.js';
import { createReadStream, existsSync, statSync, unlinkSync } from 'node:fs';
import { bodyLimit } from 'hono/body-limit';
import {
  clientIp,
  ensureCsrfToken,
  sessionUserFromRequest,
  verifyCsrf,
  type SessionUser,
} from '../session.js';
import { avatarUrlOf } from '../avatar.js';
import { getThread, listForums, loadThreadTagIds, type ForumRow, type ThreadDetailRow } from '../repo.js';
import { canEditPost, createReply, createThread, deleteReply, deleteThread, getPostDetail, updatePost } from '../post-write.js';
import { PostEditorPage, type PostEditorMode } from '../views/post-editor.js';
import { listVisibleTagsByForum, pickTagIdsForForum, setThreadTags } from '../tags.js';
import type { LayoutUser } from '../views/layout.js';
import { loadHeaderLinks, loadHighlight, loadSiteInfo, renderErrorPage } from './shared.js';
import { renderThreadPage } from './thread.js';

function layoutUserOfSession(user: SessionUser): LayoutUser {
  return { uid: user.uid, username: user.username, avatarUrl: avatarUrlOf(user.uid, user.avatar), isAdmin: user.isAdmin };
}

function requestPath(c: Context): string {
  const url = new URL(c.req.url);
  return `${url.pathname}${url.search}`;
}

function loginRedirect(c: Context, nextPath: string): Response {
  return c.redirect(`/login?next=${encodeURIComponent(nextPath)}`, 302);
}

function parseId(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** JSON 响应（上传接口用；显式 no-store，避免代理缓存） */
function jsonOf(payload: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

interface EditorRenderOptions {
  readonly mode: PostEditorMode;
  readonly heading: string;
  readonly action: string;
  readonly cancelHref: string;
  readonly subject?: string | undefined;
  readonly message: string;
  readonly forums?: readonly ForumRow[] | undefined;
  readonly fid?: number | undefined;
  readonly activeFid?: number | undefined;
  readonly error?: string | undefined;
  readonly status?: number | undefined;
  readonly existingFiles?: ReturnType<typeof listAttachesByPid> | undefined;
  /** 当前所选版块的可选标签（new-thread / edit-thread 用） */
  readonly forumTags?: ReturnType<typeof listVisibleTagsByForum> | undefined;
  /** 已选标签 id（编辑回填） */
  readonly selectedTagIds?: readonly number[] | undefined;
  /** 发帖页：全部可见版块 → 标签，供前端切换联动 */
  readonly tagsByForum?: Record<string, ReadonlyArray<{ tagid: number; name: string; style?: string }>> | undefined;
}

function renderEditor(
  c: Context,
  db: AppDatabase,
  user: SessionUser,
  options: EditorRenderOptions,
): Response {
  return htmlResponseOf(
    c,
    PostEditorPage({
      user: layoutUserOfSession(user),
      csrfToken: ensureCsrfToken(c, isSecureRequest(c)),
      site: loadSiteInfo(db),
      highlight: loadHighlight(db),
      headerLinks: loadHeaderLinks(db),
      navForums: [],
      activeFid: options.activeFid ?? 0,
      mode: options.mode,
      heading: options.heading,
      action: options.action,
      cancelHref: options.cancelHref,
      subject: options.subject,
      message: options.message,
      forums: options.forums,
      fid: options.fid,
      error: options.error,
      attachMaxText: formatSize(attachMaxBytes(db)),
      attachExt: allowExtList(db),
      existingFiles: options.existingFiles,
      forumTags: options.forumTags,
      selectedTagIds: options.selectedTagIds,
      tagsByForum: options.tagsByForum,
    }),
    options.status ?? 200,
  );
}

export function registerPostRoutes(app: Hono, db: AppDatabase, dataDir: string): void {
  /* --------------------------- 正文图片上传 --------------------------- */
  // 可视化编辑器的「图片」按钮：登录用户 multipart 上传，返回 {ok, url}。
  // 上限 2MB + 表单余量；类型按文件头识别（saveAttachImage 内），不信 Content-Type。
  app.post(
    '/upload/image',
    bodyLimit({
      maxSize: UPLOAD_IMAGE_MAX_BYTES + 64 * 1024,
      onError: () => jsonOf({ ok: false, error: '图片不能超过 2MB' }, 413),
    }),
    async (c) => {
      const user = sessionUserFromRequest(db, c);
      if (user === undefined) return jsonOf({ ok: false, error: '请先登录' }, 401);

      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        return jsonOf({ ok: false, error: '请求格式错误' }, 400);
      }

      // CSRF：与表单同一套 token（字段名 _csrf，见 admin/schema.ts CSRF_FIELD）
      const token = form.get('_csrf');
      if (typeof token !== 'string' || token === '' || !verifyCsrf(c, token)) {
        return jsonOf({ ok: false, error: 'CSRF 校验失败，请刷新页面后重试。' }, 403);
      }

      const file = form.get('file');
      if (file === null || typeof file === 'string') {
        return jsonOf({ ok: false, error: '没有收到文件' }, 400);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const saved = saveAttachImage(dataDir, bytes);
      if (!saved.ok) return jsonOf({ ok: false, error: saved.error }, 400);
      return jsonOf({ ok: true, url: saved.url }, 200);
    },
  );

  /* --------------------------- 附件上传 / 下载 --------------------------- */
  // 上传：登录用户 multipart，返回 {ok, aid, name, sizeText, isImage, url, downloadUrl}
  // 文件立即落盘并在 attaches 表建「未绑定」记录；发帖/编辑时再绑定（见 parseAids/bindAttaches）。
  app.post(
    '/attach-create',
    bodyLimit({
      maxSize: 100 * 1024 * 1024 + 128 * 1024,
      onError: () => jsonOf({ ok: false, error: '附件过大' }, 413),
    }),
    async (c) => {
      const user = sessionUserFromRequest(db, c);
      if (user === undefined) return jsonOf({ ok: false, error: '请先登录' }, 401);

      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        return jsonOf({ ok: false, error: '请求格式错误' }, 400);
      }

      const token = form.get('_csrf');
      if (typeof token !== 'string' || token === '' || !verifyCsrf(c, token)) {
        return jsonOf({ ok: false, error: 'CSRF 校验失败，请刷新页面后重试。' }, 403);
      }

      const file = form.get('file');
      if (file === null || typeof file === 'string') return jsonOf({ ok: false, error: '没有收到文件' }, 400);

      const bytes = new Uint8Array(await file.arrayBuffer());
      const saved = saveAttach(db, dataDir, { uid: user.uid, name: file.name, bytes });
      if (!saved.ok) return jsonOf({ ok: false, error: saved.error }, 400);

      return jsonOf(
        {
          ok: true,
          aid: saved.aid,
          name: saved.view.name,
          sizeText: saved.view.sizeText,
          isImage: saved.view.isImage,
          url: saved.view.url,
          downloadUrl: saved.view.downloadUrl,
        },
        200,
      );
    },
  );

  // 下载：所有访客可下（旧站 allowdown 默认放行），先校验路径再流式输出。
  app.get('/attach-download/:aid', async (c) => {
    const aid = parseId(c.req.param('aid'));
    if (aid === undefined) return renderErrorPage(c, db, 404, '附件不存在。');
    const attach = getAttach(db, aid);
    if (attach === undefined) return renderErrorPage(c, db, 404, '附件不存在或已被删除。');

    const absolute = attachAbsolutePath(dataDir, attach.filename);
    if (absolute === undefined || !existsSync(absolute)) return renderErrorPage(c, db, 404, '附件文件已丢失。');

    let size = 0;
    try {
      size = statSync(absolute).size;
    } catch {
      return renderErrorPage(c, db, 404, '附件文件已丢失。');
    }

    increaseDownloads(db, aid);

    // 文件名按 RFC 5987 编码，兼容中文；回落 ASCII 名避免头部非法字符
    const asciiName = attach.orgfilename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    const encodedName = encodeURIComponent(attach.orgfilename);

    const nodeStream = createReadStream(absolute);
    const webStream = (await import('node:stream')).Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(size),
        'content-disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });

  /* ------------------------------- 发新帖 ------------------------------- */

  app.get('/thread-create', (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, requestPath(c));

    const forums = listForums(db, { onlyVisible: true });
    if (forums.length === 0) return renderErrorPage(c, db, 400, '暂无可用版块，无法发帖。');

    const requestedFid = parseId(c.req.query('fid'));
    const fid =
      requestedFid !== undefined && forums.some((forum) => forum.fid === requestedFid)
        ? requestedFid
        : forums[0]!.fid;

    const tagsByForum: Record<string, Array<{ tagid: number; name: string; style?: string }>> = {};
    for (const forum of forums) {
      tagsByForum[String(forum.fid)] = listVisibleTagsByForum(db, forum.fid).map((tag) => ({
        tagid: tag.tagid,
        name: tag.name,
        ...(tag.style === undefined ? {} : { style: tag.style }),
      }));
    }

    return renderEditor(c, db, user, {
      mode: 'new-thread',
      heading: '发表新帖',
      action: '/thread-create',
      cancelHref: '/',
      subject: '',
      message: '',
      forums,
      fid,
      forumTags: listVisibleTagsByForum(db, fid),
      tagsByForum,
    });
  });

  app.post('/thread-create', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/thread-create');

    const form = await readForm(c);
    const forums = listForums(db, { onlyVisible: true });
    const requestedFid = parseId(form['fid']);
    const fid =
      requestedFid !== undefined && forums.some((forum) => forum.fid === requestedFid)
        ? requestedFid
        : (forums[0]?.fid ?? 0);
    const subject = form['subject'] ?? '';
    const message = form['message'] ?? '';

    const result = createThread(db, {
      fid,
      uid: user.uid,
      subject,
      message,
      ip: ipToInt(clientIp(c)),
    });
    if (!result.ok) {
      return renderEditor(c, db, user, {
        mode: 'new-thread',
        heading: '发表新帖',
        action: '/thread-create',
        cancelHref: '/',
        subject,
        message,
        forums,
        fid,
        forumTags: listVisibleTagsByForum(db, fid),
        selectedTagIds: parseAids(form['tagids']),
        error: result.error,
        status: 400,
      });
    }
    // 附件绑定：只认本人名下、尚未绑定的 aid（防越权）
    bindAttaches(db, {
      aids: parseAids(form['attach_aids']),
      uid: user.uid,
      tid: result.value.tid,
      pid: result.value.pid,
    });
    const tagIds = pickTagIdsForForum(db, fid, (form['tagids'] ?? '').split(',').filter((x) => x !== ''));
    if (tagIds.length > 0) setThreadTags(db, result.value.tid, tagIds);
    return c.redirect(`/t/${result.value.tid}`, 302);
  });

  /* ------------------------------- 编辑主题 ------------------------------- */

  app.get('/t/:tid/edit', (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, requestPath(c));

    const tid = parseId(c.req.param('tid'));
    if (tid === undefined) return renderErrorPage(c, db, 404, '主题不存在。');
    const thread = getThread(db, tid);
    if (thread === undefined) return renderErrorPage(c, db, 404, '主题不存在或已被删除。');
    const first = getPostDetail(db, thread.firstpid);
    if (first === undefined) return renderErrorPage(c, db, 404, '主题首帖不存在。');
    if (!canEditPost(user, first)) return renderErrorPage(c, db, 403, '无权编辑该主题。');

    return renderEditor(c, db, user, {
      mode: 'edit-thread',
      heading: '编辑主题',
      action: `/t/${tid}/edit`,
      cancelHref: `/t/${tid}`,
      subject: thread.subject,
      message: first.message,
      activeFid: thread.fid,
      existingFiles: listAttachesByPid(db, first.pid),
      forumTags: listVisibleTagsByForum(db, thread.fid),
      selectedTagIds: loadThreadTagIds(db, tid),
    });
  });

  app.post('/t/:tid/edit', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/');

    const tid = parseId(c.req.param('tid'));
    if (tid === undefined) return renderErrorPage(c, db, 404, '主题不存在。');
    const thread = getThread(db, tid);
    if (thread === undefined) return renderErrorPage(c, db, 404, '主题不存在或已被删除。');
    const first = getPostDetail(db, thread.firstpid);
    if (first === undefined) return renderErrorPage(c, db, 404, '主题首帖不存在。');
    if (!canEditPost(user, first)) return renderErrorPage(c, db, 403, '无权编辑该主题。');

    const form = await readForm(c);
    const subject = form['subject'] ?? '';
    const message = form['message'] ?? '';
    const result = updatePost(db, { pid: first.pid, user, message, subject });
    if (!result.ok) {
      return renderEditor(c, db, user, {
        mode: 'edit-thread',
        heading: '编辑主题',
        action: `/t/${tid}/edit`,
        cancelHref: `/t/${tid}`,
        subject,
        message,
        activeFid: thread.fid,
        error: result.error,
        status: 400,
        existingFiles: listAttachesByPid(db, first.pid),
        forumTags: listVisibleTagsByForum(db, thread.fid),
        selectedTagIds: loadThreadTagIds(db, tid),
      });
    }
    bindAttaches(db, {
      aids: parseAids(form['attach_aids']),
      uid: user.uid,
      tid,
      pid: first.pid,
    });
    const picked = pickTagIdsForForum(db, thread.fid, (form['tagids'] ?? '').split(',').filter((x) => x !== ''));
    setThreadTags(db, tid, picked);
    return c.redirect(`/t/${tid}`, 302);
  });

  /* ------------------------------- 编辑回复 ------------------------------- */

  app.get('/p/:pid/edit', (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, requestPath(c));

    const pid = parseId(c.req.param('pid'));
    if (pid === undefined) return renderErrorPage(c, db, 404, '帖子不存在。');
    const post = getPostDetail(db, pid);
    if (post === undefined) return renderErrorPage(c, db, 404, '帖子不存在或已被删除。');
    if (post.isfirst === 1) return c.redirect(`/t/${post.tid}/edit`, 302);
    if (!canEditPost(user, post)) return renderErrorPage(c, db, 403, '无权编辑该帖子。');
    const thread = getThread(db, post.tid);

    return renderEditor(c, db, user, {
      mode: 'edit-reply',
      heading: '编辑回复',
      action: `/p/${pid}/edit`,
      cancelHref: `/t/${post.tid}#p${pid}`,
      message: post.message,
      activeFid: thread?.fid ?? 0,
      existingFiles: listAttachesByPid(db, pid),
    });
  });

  app.post('/p/:pid/edit', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/');

    const pid = parseId(c.req.param('pid'));
    if (pid === undefined) return renderErrorPage(c, db, 404, '帖子不存在。');
    const post = getPostDetail(db, pid);
    if (post === undefined) return renderErrorPage(c, db, 404, '帖子不存在或已被删除。');
    if (post.isfirst === 1) return c.redirect(`/t/${post.tid}/edit`, 302);
    if (!canEditPost(user, post)) return renderErrorPage(c, db, 403, '无权编辑该帖子。');
    const thread = getThread(db, post.tid);

    const form = await readForm(c);
    const message = form['message'] ?? '';
    const result = updatePost(db, { pid, user, message });
    if (!result.ok) {
      return renderEditor(c, db, user, {
        mode: 'edit-reply',
        heading: '编辑回复',
        action: `/p/${pid}/edit`,
        cancelHref: `/t/${post.tid}#p${pid}`,
        message,
        activeFid: thread?.fid ?? 0,
        error: result.error,
        status: 400,
        existingFiles: listAttachesByPid(db, pid),
      });
    }
    bindAttaches(db, { aids: parseAids(form['attach_aids']), uid: user.uid, tid: post.tid, pid });
    return c.redirect(`/t/${post.tid}#p${pid}`, 302);
  });

  /* ------------------------------- 回帖 ------------------------------- */

  app.post('/t/:tid/reply', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/');

    const tid = parseId(c.req.param('tid'));
    if (tid === undefined) return renderErrorPage(c, db, 404, '主题不存在。');
    const thread: ThreadDetailRow | undefined = getThread(db, tid);
    if (thread === undefined) return renderErrorPage(c, db, 404, '主题不存在或已被删除。');

    const form = await readForm(c);
    const message = form['message'] ?? '';
    const result = createReply(db, {
      tid,
      uid: user.uid,
      message,
      ip: ipToInt(clientIp(c)),
    });
    if (!result.ok) {
      return renderThreadPage(c, db, thread, {
        replyError: result.error,
        replyMessage: message,
        status: 400,
      });
    }
    bindAttaches(db, { aids: parseAids(form['attach_aids']), uid: user.uid, tid, pid: result.value.pid });
    return c.redirect(`/t/${tid}#p${result.value.pid}`, 302);
  });

  /* --------------------- 管理员前台删帖（v1.0.23） --------------------- */

  /** 删除磁盘附件文件（路径已经过 attachAbsolutePath 白名单校验） */
  const removeAttachFiles = (filenames: readonly string[]): void => {
    for (const filename of filenames) {
      const absolute = attachAbsolutePath(dataDir, filename);
      if (absolute === undefined) continue;
      try {
        unlinkSync(absolute);
      } catch {
        /* 文件已不存在时忽略，不影响数据库删除结果 */
      }
    }
  };

  /** 管理员：从前台删除整条主题（含全部回复与附件） */
  app.post('/t/:tid/delete', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/login');
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以删除主题。');

    const tid = parseId(c.req.param('tid'));
    if (tid === undefined) return renderErrorPage(c, db, 404, '主题不存在。');
    const thread = getThread(db, tid);
    if (thread === undefined) return renderErrorPage(c, db, 404, '主题不存在或已被删除。');

    const result = deleteThread(db, { user, tid });
    if (!result.ok) return renderErrorPage(c, db, 400, result.error);
    if (result.files !== undefined) removeAttachFiles(result.files.filenames);
    return c.redirect(`/f/${thread.fid}?notice=deleted`, 302);
  });

  /** 管理员：从前台删除单条回复（首帖需删除整条主题） */
  app.post('/p/:pid/delete', makeRequireCsrf(), async (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return loginRedirect(c, '/login');
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以删除回复。');

    const pid = parseId(c.req.param('pid'));
    if (pid === undefined) return renderErrorPage(c, db, 404, '回复不存在。');
    const post = getPostDetail(db, pid);
    if (post === undefined) return renderErrorPage(c, db, 404, '回复不存在或已被删除。');
    if (post.isfirst === 1) {
      return renderErrorPage(c, db, 400, '首帖不能单独删除，请删除整个主题。');
    }

    const result = deleteReply(db, { user, pid });
    if (!result.ok) return renderErrorPage(c, db, 400, result.error);
    if (result.files !== undefined) removeAttachFiles(result.files.filenames);
    return c.redirect(`/t/${result.value.tid}?notice=deleted`, 302);
  });
}
