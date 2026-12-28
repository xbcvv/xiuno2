/**
 * 用户侧写操作：发主题、回帖、编辑帖子。
 *
 * 铁律：所有 SQL 一律 `prepare` + 参数绑定；正文只存原文（doctype=0），
 * 展示仍统一经 `renderMessage` 渲染。权限判定集中在本模块，
 * 路由层只做登录态与参数传递。
 */

import type { AppDatabase } from './db.js';
import { nowSeconds } from './admin/schema.js';
import { readSetting } from './settings.js';
import type { PostRow } from './repo.js';

export interface WriteUser {
  readonly uid: number;
  readonly isAdmin: boolean;
}

export interface PostDetailRow extends PostRow {
  readonly isfirst: number;
}

export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

function readLimit(db: AppDatabase, key: string, fallback: number): number {
  const raw = readSetting(db, key, String(fallback)).trim();
  if (raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function charLength(text: string): number {
  return [...text].length;
}

/** 标题校验：去首尾空白后 1–120 字，不允许换行/控制字符 */
export function validateSubject(raw: string): WriteResult<string> {
  const subject = raw.trim();
  if (subject === '') return { ok: false, error: '标题不能为空。' };
  if (/[\u0000-\u001f\u007f]/.test(subject)) return { ok: false, error: '标题不能包含换行或控制字符。' };
  if (charLength(subject) > 120) return { ok: false, error: '标题不能超过 120 字。' };
  return { ok: true, value: subject };
}

/** 正文校验：长度受后台 `post.minLength` / `post.maxLength` 约束 */
export function validateMessage(db: AppDatabase, raw: string): WriteResult<string> {
  const message = raw.trim();
  const min = readLimit(db, 'post.minLength', 1);
  const max = readLimit(db, 'post.maxLength', 20000);
  const len = charLength(message);
  if (len === 0) return { ok: false, error: '正文不能为空。' };
  if (len < min) return { ok: false, error: `正文不能少于 ${min} 字。` };
  if (len > max) return { ok: false, error: `正文不能超过 ${max} 字。` };
  return { ok: true, value: message };
}

/** 发帖间隔（秒）：0 表示不限制 */
function checkInterval(db: AppDatabase, uid: number, now: number): WriteResult<null> {
  const interval = readLimit(db, 'post.interval', 0);
  if (interval <= 0) return { ok: true, value: null };
  const row = db.prepare('SELECT MAX(create_date) AS last FROM posts WHERE uid = ?').get(uid) as
    | { last: number | null }
    | undefined;
  const last = row?.last ?? 0;
  if (last > 0 && now - last < interval) {
    const wait = interval - (now - last);
    return { ok: false, error: `发帖间隔过短，请 ${wait} 秒后再试。` };
  }
  return { ok: true, value: null };
}

export interface CreateThreadInput {
  readonly fid: number;
  readonly uid: number;
  readonly subject: string;
  readonly message: string;
  readonly ip?: number;
}

export interface CreateThreadValue {
  readonly tid: number;
  readonly pid: number;
}

/** 发表新主题（主题 + 首帖 + 用户计数在同一事务内完成） */
export function createThread(db: AppDatabase, input: CreateThreadInput): WriteResult<CreateThreadValue> {
  const subject = validateSubject(input.subject);
  if (!subject.ok) return subject;
  const message = validateMessage(db, input.message);
  if (!message.ok) return message;

  const forum = db.prepare('SELECT fid FROM forums WHERE fid = ?').get(input.fid) as { fid: number } | undefined;
  if (forum === undefined) return { ok: false, error: '版块不存在。' };

  const now = nowSeconds();
  const interval = checkInterval(db, input.uid, now);
  if (!interval.ok) return interval;

  const run = db.transaction(() => {
    const threadInfo = db
      .prepare(
        `INSERT INTO threads (fid, uid, subject, create_date, last_date, views, posts, firstpid, lastuid, lastpid)
         VALUES (?, ?, ?, ?, ?, 0, 1, 0, ?, 0)`,
      )
      .run(input.fid, input.uid, subject.value, now, now, input.uid);
    const tid = Number(threadInfo.lastInsertRowid);

    const postInfo = db
      .prepare(
        `INSERT INTO posts (tid, uid, isfirst, create_date, userip, doctype, message)
         VALUES (?, ?, 1, ?, ?, 0, ?)`,
      )
      .run(tid, input.uid, now, input.ip ?? 0, message.value);
    const pid = Number(postInfo.lastInsertRowid);

    db.prepare('UPDATE threads SET firstpid = ?, lastpid = ? WHERE tid = ?').run(pid, pid, tid);
    db.prepare('UPDATE users SET threads = threads + 1, posts = posts + 1 WHERE uid = ?').run(input.uid);
    return { tid, pid };
  });

  return { ok: true, value: run() };
}

export interface CreateReplyInput {
  readonly tid: number;
  readonly uid: number;
  readonly message: string;
  readonly ip?: number;
}

/** 回帖：写 posts、更新主题最后回复与计数、用户帖子数 */
export function createReply(db: AppDatabase, input: CreateReplyInput): WriteResult<{ pid: number }> {
  const thread = db.prepare('SELECT tid, closed FROM threads WHERE tid = ?').get(input.tid) as
    | { tid: number; closed: number }
    | undefined;
  if (thread === undefined) return { ok: false, error: '主题不存在。' };
  if (thread.closed !== 0) return { ok: false, error: '本帖已关闭，无法回复。' };

  const message = validateMessage(db, input.message);
  if (!message.ok) return message;

  const now = nowSeconds();
  const interval = checkInterval(db, input.uid, now);
  if (!interval.ok) return interval;

  const run = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO posts (tid, uid, isfirst, create_date, userip, doctype, message)
         VALUES (?, ?, 0, ?, ?, 0, ?)`,
      )
      .run(input.tid, input.uid, now, input.ip ?? 0, message.value);
    const pid = Number(info.lastInsertRowid);
    db.prepare('UPDATE threads SET posts = posts + 1, last_date = ?, lastpid = ?, lastuid = ? WHERE tid = ?').run(
      now,
      pid,
      input.uid,
      input.tid,
    );
    db.prepare('UPDATE users SET posts = posts + 1 WHERE uid = ?').run(input.uid);
    return { pid };
  });

  return { ok: true, value: run() };
}

/** 读取单帖（含 tid/isfirst），不存在返回 undefined */
export function getPostDetail(db: AppDatabase, pid: number): PostDetailRow | undefined {
  return db
    .prepare(
      `SELECT p.pid, p.tid, p.uid, p.isfirst, p.create_date, p.doctype, p.message,
              COALESCE(u.username, '') AS username, COALESCE(u.avatar, '') AS avatar
         FROM posts p
         LEFT JOIN users u ON u.uid = p.uid
        WHERE p.pid = ?`,
    )
    .get(pid) as PostDetailRow | undefined;
}

/** 作者或管理员可编辑 */
export function canEditPost(user: WriteUser, post: Pick<PostRow, 'uid'>): boolean {
  return user.isAdmin || user.uid === post.uid;
}

export interface UpdatePostInput {
  readonly pid: number;
  readonly user: WriteUser;
  readonly message: string;
  /** 仅首帖允许改标题；不传表示不改 */
  readonly subject?: string;
}

export interface UpdatePostValue {
  readonly tid: number;
  readonly pid: number;
  readonly isFirst: boolean;
}

/** 编辑帖子；首帖可同时改标题。权限不足返回 ok:false */
export function updatePost(db: AppDatabase, input: UpdatePostInput): WriteResult<UpdatePostValue> {
  const post = getPostDetail(db, input.pid);
  if (post === undefined) return { ok: false, error: '帖子不存在。' };
  if (!canEditPost(input.user, post)) return { ok: false, error: '无权编辑该帖子。' };

  const isFirst = post.isfirst === 1;
  let subjectValue: string | undefined;
  if (isFirst && input.subject !== undefined) {
    const subject = validateSubject(input.subject);
    if (!subject.ok) return subject;
    subjectValue = subject.value;
  }

  const message = validateMessage(db, input.message);
  if (!message.ok) return message;

  const run = db.transaction(() => {
    db.prepare('UPDATE posts SET message = ? WHERE pid = ?').run(message.value, post.pid);
    if (isFirst && subjectValue !== undefined) {
      db.prepare('UPDATE threads SET subject = ? WHERE tid = ?').run(subjectValue, post.tid);
    }
  });
  run();

  return { ok: true, value: { tid: post.tid, pid: post.pid, isFirst } };
}

/* ------------------------------- 管理员删帖（v1.0.23） ------------------------------- */

/** 删除前需要清理的附件文件名（由调用方用 `attachAbsolutePath` 解析绝对路径后删盘） */
export interface DeletedAttachFiles {
  readonly filenames: readonly string[];
}

export type DeleteThreadResult =
  | { ok: true; value: { tid: number }; files?: DeletedAttachFiles }
  | { ok: false; error: string };

/**
 * 管理员删除整条主题（含全部回复 + 附件 + 标签关联 + 计数回滚）。
 *
 * 口径对照旧站 `thread_delete()`：
 * - 删 `posts` 全部行与 `attaches` 行（附件文件由路由层删盘，数据库只做事务内删除）；
 * - 回滚 `users.threads`（楼主 -1）与 `users.posts`（所有发帖人按删掉的首帖/回复分别 -1）；
 * - 回滚精华计数：主题曾是精华时 `users.digests` / `digests_3` 与 `users.posts` 同步；
 * - 删 `thread_tags` 关联；`threads` 主行最后删除。
 *
 * 权限：非管理员一律拒绝（与旧站 `allowdelete` 只给管理员组一致）。
 */
export function deleteThread(db: AppDatabase, input: { readonly user: WriteUser; readonly tid: number }): DeleteThreadResult {
  if (!input.user.isAdmin) return { ok: false, error: '只有管理员可以删除主题。' };
  const thread = db
    .prepare('SELECT tid, uid, digest FROM threads WHERE tid = ?')
    .get(input.tid) as { tid: number; uid: number; digest: number } | undefined;
  if (thread === undefined) return { ok: false, error: '主题不存在。' };

  const posts = db.prepare('SELECT pid, uid, isfirst FROM posts WHERE tid = ?').all(input.tid) as Array<{
    pid: number;
    uid: number;
    isfirst: number;
  }>;
  const files = db
    .prepare('SELECT filename FROM attaches WHERE tid = ? OR pid IN (SELECT pid FROM posts WHERE tid = ?)')
    .all(input.tid, input.tid) as Array<{ filename: string }>;

  const run = db.transaction(() => {
    const replyAuthors = new Map<number, number>();
    let firstUid = thread.uid;
    for (const post of posts) {
      if (post.isfirst === 1) {
        firstUid = post.uid;
      } else if (post.uid > 0) {
        replyAuthors.set(post.uid, (replyAuthors.get(post.uid) ?? 0) + 1);
      }
    }
    db.prepare('DELETE FROM attaches WHERE tid = ? OR pid IN (SELECT pid FROM posts WHERE tid = ?)').run(input.tid, input.tid);
    db.prepare('DELETE FROM posts WHERE tid = ?').run(input.tid);
    db.prepare('DELETE FROM thread_tags WHERE tid = ?').run(input.tid);
    db.prepare('DELETE FROM threads WHERE tid = ?').run(input.tid);

    if (firstUid > 0) {
      db.prepare('UPDATE users SET threads = MAX(0, threads - 1), posts = MAX(0, posts - 1) WHERE uid = ?').run(firstUid);
    }
    for (const [uid, count] of replyAuthors) {
      db.prepare('UPDATE users SET posts = MAX(0, posts - ?) WHERE uid = ?').run(count, uid);
    }
    if (firstUid > 0 && thread.digest > 0) {
      db.prepare('UPDATE users SET digests = MAX(0, digests - 1) WHERE uid = ?').run(firstUid);
    }
    if (firstUid > 0 && thread.digest === 3) {
      db.prepare('UPDATE users SET digests_3 = MAX(0, digests_3 - 1) WHERE uid = ?').run(firstUid);
    }
  });
  run();

  return { ok: true, value: { tid: input.tid }, files: { filenames: files.map((f) => f.filename) } };
}

export type DeleteReplyResult =
  | { ok: true; value: { pid: number; tid: number }; files?: DeletedAttachFiles }
  | { ok: false; error: string };

/**
 * 管理员删除单条回复（首帖不允许走这里，删首帖 = 删整条主题）。
 *
 * 口径对照旧站 `post_delete()`：
 * - `threads.posts - 1`、回复作者 `users.posts - 1`；
 * - 若删的是最后一条回复（`threads.lastpid == pid`），把 `lastpid/lastuid/last_date` 回退到剩余最后一条；
 * - 附件行一并删除，文件由路由层删盘。
 */
export function deleteReply(db: AppDatabase, input: { readonly user: WriteUser; readonly pid: number }): DeleteReplyResult {
  if (!input.user.isAdmin) return { ok: false, error: '只有管理员可以删除回复。' };
  const post = db
    .prepare('SELECT pid, tid, uid, isfirst FROM posts WHERE pid = ?')
    .get(input.pid) as { pid: number; tid: number; uid: number; isfirst: number } | undefined;
  if (post === undefined) return { ok: false, error: '回复不存在。' };
  if (post.isfirst === 1) return { ok: false, error: '首帖不能单独删除，请删除整个主题。' };

  const files = db.prepare('SELECT filename FROM attaches WHERE pid = ?').all(input.pid) as Array<{ filename: string }>;
  const thread = db
    .prepare('SELECT tid, lastpid FROM threads WHERE tid = ?')
    .get(post.tid) as { tid: number; lastpid: number } | undefined;

  const run = db.transaction(() => {
    db.prepare('DELETE FROM attaches WHERE pid = ?').run(input.pid);
    db.prepare('DELETE FROM posts WHERE pid = ?').run(input.pid);
    db.prepare('UPDATE threads SET posts = MAX(0, posts - 1) WHERE tid = ?').run(post.tid);
    if (post.uid > 0) {
      db.prepare('UPDATE users SET posts = MAX(0, posts - 1) WHERE uid = ?').run(post.uid);
    }
    if (thread !== undefined && thread.lastpid === input.pid) {
      const last = db
        .prepare(
          'SELECT pid, uid, create_date FROM posts WHERE tid = ? ORDER BY isfirst DESC, pid DESC LIMIT 1',
        )
        .get(post.tid) as { pid: number; uid: number; create_date: number } | undefined;
      if (last !== undefined) {
        db.prepare('UPDATE threads SET lastpid = ?, lastuid = ?, last_date = ? WHERE tid = ?').run(
          last.pid,
          last.uid,
          last.create_date,
          post.tid,
        );
      }
    }
  });
  run();

  return { ok: true, value: { pid: input.pid, tid: post.tid }, files: { filenames: files.map((f) => f.filename) } };
}
