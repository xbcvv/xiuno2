/**
 * 数据访问层。
 *
 * 铁律 6：所有 SQL 一律 `prepare` + 参数绑定，不做字符串拼接。
 * 时间字段在库内是 Unix 秒整数，这里读出来也保持整数，由视图层格式化。
 */

import type { AppDatabase } from './db.js';
import { renderMessage } from './message/render.js';
import { attachViewOf, type AttachRow, type AttachView } from './attach.js';

export interface LinkRow {
  id: number;
  slot: string;
  group_id: number;
  title: string;
  url: string;
  icon: string;
  sort: number;
  clicks: number;
  target: string;
  visible: number;
}

export interface LinkGroupRow {
  id: number;
  title: string;
  sort: number;
}

export interface ForumRow {
  fid: number;
  name: string;
  brief: string;
  /** 版块公告（空 = 不显示公告块） */
  announcement: string;
  /** 排序权重（小在前） */
  orderby: number;
  create_date: number;
  /** 是否在前台显示（0 = 隐藏，后台仍可管理） */
  visible: number;
  /** 版块图标：站内相对路径（/media/forum/...，历史值 /img/forum/...）或 https 外链；空串 = 默认图标（v1.0.19） */
  icon: string;
}

export interface ThreadListRow {
  tid: number;
  fid: number;
  uid: number;
  subject: string;
  create_date: number;
  last_date: number;
  views: number;
  posts: number;
  top: number;
  digest: number;
  /** 标题高亮标记：`#RRGGBB` 颜色，或旧站遗留档位 `1`–`5`（按 highlight.conf 取色）；空 = 不高亮 */
  hlight: string;
  /** 标题高亮是否加粗（旧站 huux_hlight 的 hlight_sNw=700） */
  hlight_bold: number;
  /** 是否关闭回复（1 = 已关闭，旧站 threads.closed；v1.0.23 列表加「已关闭」标记） */
  closed?: number;
  username: string;
}

/** 标签 */
export interface TagRow {
  tagid: number;
  name: string;
  count: number;
  /** 标签颜色（Bootstrap badge 修饰符，如 'primary'；空 = 默认灰）。v1.0.14 起有值 */
  style?: string;
}

/** 友链 */
export interface FriendLinkRow {
  id: number;
  name: string;
  url: string;
  sort: number;
}

export interface ThreadDetailRow extends ThreadListRow {
  /** 作者头像时间戳（旧站 users.avatar 原值） */
  avatar: string;
  closed: number;
  firstpid: number;
  lastpid: number;
  images: number;
  files: number;
}

export interface PostRow {
  pid: number;
  tid: number;
  uid: number;
  isfirst: number;
  create_date: number;
  doctype: number;
  message: string;
  username: string;
  avatar: string;
}

export interface RenderedPost {
  pid: number;
  uid: number;
  username: string;
  avatar: string;
  isfirst: boolean;
  createDate: number;
  /** 经 renderMessage 处理后的安全 HTML（唯一允许注入页面的正文来源） */
  html: string;
  /** 该帖附件（已排序，含下载地址；无附件为空数组） */
  files: AttachView[];
}

/** 首页里一个图标墙分区 */
export interface HomeLinkGroup {
  id: number;
  title: string;
  sort: number;
  links: LinkRow[];
}

/** 首页数据 */
export interface HomeData {
  forums: ForumRow[];
  iconGroups: HomeLinkGroup[];
  headerLinks: LinkRow[];
  friendlinks: FriendLinkRow[];
}

/** 列表页每页条数 */
export const PAGE_SIZE = 20;

/** 列表类查询的公共列（拼接的是常量片段，不含任何用户输入） */
const THREAD_LIST_COLUMNS = `t.tid, t.fid, t.uid, t.subject, t.create_date, t.last_date, t.views, t.posts,
              t.top, t.digest, t.hlight, t.hlight_bold, t.closed, COALESCE(u.username, '') AS username`;

/** 首页：论坛列表 + 图标墙（slot='home_panel'，按 group_id 分组） */
export function loadHomeData(db: AppDatabase): HomeData {
  const forums = listForums(db, { onlyVisible: true });

  const headerLinks = db
    .prepare(
      "SELECT id, slot, group_id, title, url, icon, sort, clicks, target, visible FROM links WHERE slot = ? AND visible = ? ORDER BY sort DESC, id ASC",
    )
    .all('header', 1) as LinkRow[];

  const groups = db
    .prepare('SELECT id, title, sort FROM link_groups ORDER BY sort DESC, id ASC')
    .all() as LinkGroupRow[];

  const panelLinks = db
    .prepare(
      "SELECT id, slot, group_id, title, url, icon, sort, clicks, target, visible FROM links WHERE slot = ? AND visible = ? ORDER BY sort DESC, id ASC",
    )
    .all('home_panel', 1) as LinkRow[];

  const grouped = new Map<number, LinkRow[]>();
  for (const link of panelLinks) {
    const bucket = grouped.get(link.group_id);
    if (bucket === undefined) {
      grouped.set(link.group_id, [link]);
    } else {
      bucket.push(link);
    }
  }

  const iconGroups: HomeLinkGroup[] = [];
  for (const group of groups) {
    const links = grouped.get(group.id);
    if (links === undefined) continue;
    iconGroups.push({ id: group.id, title: group.title, sort: group.sort, links });
    grouped.delete(group.id);
  }
  // 有链接但没有对应分区标题的，兜底成一个「未分组」块，避免数据静默丢失
  for (const [groupId, links] of grouped) {
    iconGroups.push({ id: groupId, title: '', sort: -1, links });
  }

  return { forums, iconGroups, headerLinks, friendlinks: loadFriendLinks(db) };
}

/** 友链（全量，sort 降序、同序按 id 升序） */
export function loadFriendLinks(db: AppDatabase): FriendLinkRow[] {
  return db.prepare('SELECT id, name, url, sort FROM friendlinks ORDER BY sort DESC, id ASC').all() as FriendLinkRow[];
}

/** 全部版块（按后台排序；`onlyVisible` 时过滤隐藏版块） */
export function listForums(db: AppDatabase, options: { readonly onlyVisible?: boolean } = {}): ForumRow[] {
  const where = options.onlyVisible === true ? 'WHERE visible = 1' : '';
  return db
    .prepare(
      `SELECT fid, name, brief, announcement, orderby, create_date, visible, icon
         FROM forums ${where} ORDER BY orderby ASC, fid ASC`,
    )
    .all() as ForumRow[];
}

/** 读取单个版块；不存在返回 undefined */
export function getForum(db: AppDatabase, fid: number): ForumRow | undefined {
  return db
    .prepare(
      'SELECT fid, name, brief, announcement, orderby, create_date, visible, icon FROM forums WHERE fid = ?',
    )
    .get(fid) as ForumRow | undefined;
}

export interface ThreadPage {
  threads: ThreadListRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}

/** 版块主题列表：置顶优先，按 last_date 降序，分页 */
export function listThreads(
  db: AppDatabase,
  fid: number,
  page: number,
  options: { readonly digestOnly?: boolean } = {},
): ThreadPage {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const digest = options.digestOnly === true ? ' AND t.digest > 0' : '';

  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM threads t WHERE t.fid = ?${digest}`).get(fid) as
    | { n: number }
    | undefined;
  const total = totalRow?.n ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);

  const threads = db
    .prepare(
      `SELECT ${THREAD_LIST_COLUMNS}
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
        WHERE t.fid = ?${digest}
        ORDER BY t.top DESC, t.last_date DESC, t.tid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(fid, PAGE_SIZE, (safePage - 1) * PAGE_SIZE) as ThreadListRow[];

  return { threads, total, page: safePage, pageCount, pageSize: PAGE_SIZE };
}

/**
 * 全站主题列表（首页用）：跨版块，置顶优先，按 last_date 降序，分页 20。
 *
 * 与 `listThreads` 的区别只在不带 fid 过滤；排序与分页规则完全一致。
 */
export function listLatestThreads(
  db: AppDatabase,
  page: number,
  options: { readonly digestOnly?: boolean } = {},
): ThreadPage {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const digestOnly = options.digestOnly === true;
  const where = digestOnly ? 'WHERE t.digest > 0' : '';

  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM threads t ${where}`).get() as
    | { n: number }
    | undefined;
  const total = totalRow?.n ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);

  const threads = db
    .prepare(
      `SELECT ${THREAD_LIST_COLUMNS}
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
        ${where}
        ORDER BY t.top DESC, t.last_date DESC, t.tid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(PAGE_SIZE, (safePage - 1) * PAGE_SIZE) as ThreadListRow[];

  return { threads, total, page: safePage, pageCount, pageSize: PAGE_SIZE };
}

/** 回复总数（不含楼主帖）——首页「帖子数」用 */
export function countReplies(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM posts WHERE isfirst = 0').get() as
    | { n: number }
    | undefined;
  return row?.n ?? 0;
}

/** 帖子总数（含楼主楼）——首页/版块侧栏「帖子数」用，与旧站口径一致 */
export function countPosts(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM posts').get() as { n: number } | undefined;
  return row?.n ?? 0;
}

/** 用户总数——首页「用户数」用 */
export function countUsers(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number } | undefined;
  return row?.n ?? 0;
}

/** 某用户发布的主题（用户中心「论坛帖子」用，最多 100 条，按最后回复倒序） */
export function listThreadsByUid(db: AppDatabase, uid: number, limit = 100): ThreadListRow[] {
  const safeLimit = Number.isInteger(limit) && limit > 0 && limit <= 200 ? limit : 100;
  return db
    .prepare(
      `SELECT ${THREAD_LIST_COLUMNS}
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
        WHERE t.uid = ?
        ORDER BY t.last_date DESC, t.tid DESC
        LIMIT ?`,
    )
    .all(uid, safeLimit) as ThreadListRow[];
}

/** 读取主题；不存在返回 undefined */
export function getThread(db: AppDatabase, tid: number): ThreadDetailRow | undefined {
  return db
    .prepare(
      `SELECT t.tid, t.fid, t.uid, t.subject, t.create_date, t.last_date, t.views, t.posts,
              t.top, t.digest, t.hlight, t.hlight_bold, t.closed, t.firstpid, t.lastpid, t.images, t.files,
              COALESCE(u.username, '') AS username, COALESCE(u.avatar, '') AS avatar
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
        WHERE t.tid = ?`,
    )
    .get(tid) as ThreadDetailRow | undefined;
}

/**
 * 读取主题下全部帖子并按 pid 升序返回。
 *
 * 正文一律经 `renderMessage` 渲染，调用方只能拿到 HTML 字符串，不允许自己拼。
 */
export function listRenderedPosts(db: AppDatabase, tid: number): RenderedPost[] {
  const rows = db
    .prepare(
      `SELECT p.pid, p.tid, p.uid, p.isfirst, p.create_date, p.doctype, p.message,
              COALESCE(u.username, '') AS username, COALESCE(u.avatar, '') AS avatar
         FROM posts p
         LEFT JOIN users u ON u.uid = p.uid
        WHERE p.tid = ?
        ORDER BY p.isfirst DESC, p.pid ASC`,
    )
    .all(tid) as PostRow[];

  const filesByPid = listAttachesByPids(
    db,
    rows.map((row) => row.pid),
  );

  return rows.map((row) => ({
    pid: row.pid,
    uid: row.uid,
    username: row.username,
    avatar: row.avatar,
    isfirst: row.isfirst === 1,
    createDate: row.create_date,
    html: renderMessage({ message: row.message, doctype: row.doctype }),
    files: filesByPid.get(row.pid) ?? [],
  }));
}

/** 一次性取多个帖子的附件，避免按帖查询的 N+1（首页/主题页都会用） */
function listAttachesByPids(db: AppDatabase, pids: readonly number[]): Map<number, AttachView[]> {
  const result = new Map<number, AttachView[]>();
  if (pids.length === 0) return result;
  const placeholders = pids.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT aid, tid, pid, uid, filesize, width, height, filename, orgfilename, filetype, create_date, downloads, isimage
         FROM attaches WHERE pid IN (${placeholders}) ORDER BY aid ASC`,
    )
    .all(...pids) as AttachRow[];
  for (const row of rows) {
    const list = result.get(row.pid) ?? [];
    list.push(attachViewOf(row));
    result.set(row.pid, list);
  }
  return result;
}

/** 主题总数（首页/健康检查等展示用） */
export function countThreads(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM threads').get() as { n: number } | undefined;
  return row?.n ?? 0;
}

/* ------------------------------- 标签 ------------------------------- */

/** 读取单个标签；不存在返回 undefined */
export function getTag(db: AppDatabase, tagid: number): (TagRow & { fid: number; style: string }) | undefined {
  return db
    .prepare(
      `SELECT g.tagid, g.name, g.fid, g.style,
              (SELECT COUNT(*) FROM thread_tags tt WHERE tt.tagid = g.tagid) AS count
         FROM tags g WHERE g.tagid = ?`,
    )
    .get(tagid) as (TagRow & { fid: number; style: string }) | undefined;
}

/**
 * 某版块的标签（版块页标签筛选行用）。
 *
 * v1.0.14 起标签按版块隔离：只返回 `tags.fid = 本版块` 且启用的标签，
 * 各版块互不相通（旧版此函数返回全站标签，是用户报告的缺陷）。
 */
export function listTagsByCount(db: AppDatabase, fid: number, limit = 200): TagRow[] {
  const safeLimit = Number.isInteger(limit) && limit > 0 && limit <= 1000 ? limit : 200;
  return db
    .prepare(
      `SELECT g.tagid, g.name,
              (SELECT COUNT(*) FROM thread_tags tt JOIN threads t ON t.tid = tt.tid WHERE tt.tagid = g.tagid AND t.fid = g.fid) AS count
         FROM tags g
        WHERE g.fid = ? AND g.visible = 1
        ORDER BY g.rank DESC, g.tagid ASC
        LIMIT ?`,
    )
    .all(fid, safeLimit) as TagRow[];
}

/** 版块标签（含 style 等展示字段），按 rank 降序 */
export function listForumTags(db: AppDatabase, fid: number): Array<TagRow & { style: string }> {
  return db
    .prepare(
      `SELECT g.tagid, g.name, g.style,
              (SELECT COUNT(*) FROM thread_tags tt JOIN threads t ON t.tid = tt.tid WHERE tt.tagid = g.tagid AND t.fid = g.fid) AS count
         FROM tags g
        WHERE g.fid = ? AND g.visible = 1
        ORDER BY g.rank DESC, g.tagid ASC`,
    )
    .all(fid) as Array<TagRow & { style: string }>;
}

/** 标签下的主题列表（分页 20，按 last_date 降序；排序写死，不接受外部输入） */
export function listThreadsByTag(db: AppDatabase, tagid: number, page: number): ThreadPage {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;

  // 标签所属版块（v1.0.14 标签按版块隔离：只列该版块里带此标签的主题）
  const tagRow = db.prepare('SELECT fid FROM tags WHERE tagid = ?').get(tagid) as { fid: number } | undefined;
  const fid = tagRow?.fid ?? 0;

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM thread_tags tt
         JOIN threads t ON t.tid = tt.tid
        WHERE tt.tagid = ? AND t.fid = ?`,
    )
    .get(tagid, fid) as { n: number } | undefined;
  const total = totalRow?.n ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / PAGE_SIZE);

  const threads = db
    .prepare(
      `SELECT ${THREAD_LIST_COLUMNS}
         FROM threads t
         JOIN thread_tags tt ON tt.tid = t.tid
         LEFT JOIN users u ON u.uid = t.uid
        WHERE tt.tagid = ? AND t.fid = ?
        ORDER BY t.last_date DESC, t.tid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(tagid, fid, PAGE_SIZE, (safePage - 1) * PAGE_SIZE) as ThreadListRow[];

  return { threads, total, page: safePage, pageCount, pageSize: PAGE_SIZE };
}

/** 单个主题的标签（按 tagid 升序） */
export function loadThreadTags(db: AppDatabase, tid: number): TagRow[] {
  return db
    .prepare(
      `SELECT g.tagid, g.name, g.count, g.style
         FROM thread_tags tt
         JOIN tags g ON g.tagid = tt.tagid
        WHERE tt.tid = ?
        ORDER BY g.tagid ASC`,
    )
    .all(tid) as TagRow[];
}

/**
 * 批量读取多个主题的标签。
 *
 * `IN (?,?,…)` 的占位符只由入参个数决定，值一律绑定；非整数 id 直接丢弃。
 */
export function loadTagsForThreads(db: AppDatabase, tids: readonly number[]): Map<number, TagRow[]> {
  const out = new Map<number, TagRow[]>();
  const ids = [...new Set(tids.filter((tid) => Number.isSafeInteger(tid) && tid >= 0))];
  if (ids.length === 0) return out;

  const placeholders = ids.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT tt.tid AS tid, g.tagid, g.name, g.count, g.style
         FROM thread_tags tt
         JOIN tags g ON g.tagid = tt.tagid
        WHERE tt.tid IN (${placeholders})
        ORDER BY tt.tid ASC, g.tagid ASC`,
    )
    .all(...ids) as Array<TagRow & { tid: number; style: string }>;

  for (const row of rows) {
    const bucket = out.get(row.tid);
    const tag: TagRow & { style: string } = { tagid: row.tagid, name: row.name, count: row.count, style: row.style };
    if (bucket === undefined) out.set(row.tid, [tag]);
    else bucket.push(tag);
  }
  return out;
}

/** 读取某个主题已选的标签 id（编辑页回填用） */
export function loadThreadTagIds(db: AppDatabase, tid: number): number[] {
  const rows = db.prepare('SELECT tagid FROM thread_tags WHERE tid = ? ORDER BY tagid ASC').all(tid) as Array<{
    tagid: number;
  }>;
  return rows.map((row) => row.tagid);
}

/* ------------------------------- 搜索 ------------------------------- */

/** 搜索每页条数 */
export const SEARCH_PAGE_SIZE = 20;

/** 关键词最大长度（超长截断，防超长 LIKE 拖慢查询） */
export const SEARCH_KEYWORD_MAX = 50;

/**
 * 转义 LIKE 通配符：`\` `%` `_` 一律加反斜杠前缀。
 *
 * 配合 SQL 中的 `ESCAPE '\'` 使用，保证用户输入的字面量 `%` `_` 不被当通配符。
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * 关键词搜索：标题或任一楼内帖子正文包含关键词。
 *
 * - 关键词由调用方裁剪到 `SEARCH_KEYWORD_MAX` 并转义；
 * - 排序写死 `last_date DESC, tid DESC`；
 * - 正文命中用 EXISTS 子查询，避免 JOIN posts 造成主题重复行。
 */
export function searchThreads(db: AppDatabase, keyword: string, page: number): ThreadPage {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const trimmed = keyword.trim();
  if (trimmed === '') return { threads: [], total: 0, page: 1, pageCount: 0, pageSize: SEARCH_PAGE_SIZE };

  const pattern = `%${escapeLikePattern(trimmed)}%`;
  const where = `(t.subject LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM posts p WHERE p.tid = t.tid AND p.message LIKE ? ESCAPE '\\'))`;

  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM threads t WHERE ${where}`).get(pattern, pattern) as
    | { n: number }
    | undefined;
  const total = totalRow?.n ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / SEARCH_PAGE_SIZE);

  const threads = db
    .prepare(
      `SELECT ${THREAD_LIST_COLUMNS}
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
        WHERE ${where}
        ORDER BY t.last_date DESC, t.tid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(pattern, pattern, SEARCH_PAGE_SIZE, (safePage - 1) * SEARCH_PAGE_SIZE) as ThreadListRow[];

  return { threads, total, page: safePage, pageCount, pageSize: SEARCH_PAGE_SIZE };
}
