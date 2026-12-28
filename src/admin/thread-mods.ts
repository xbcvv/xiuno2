/**
 * 后台「主题运营」（v1.0.20）：精华 / 置顶 / 标题高亮。
 *
 * 合并旧站四个插件的运营字段，字段语义照原版实现：
 * - 精华 `xn_digest`：`threads.digest` 0–3（0 取消 / 1–3 级精华），同时维护
 *   `users.digests` 与 `users.digests_3`（旧站 `thread_digest_create/delete` 的计数口径：
 *   精华总数 + 三级精华数）；
 * - 置顶 `mod_top`：`threads.top` 0 = 不置顶 / 1 = 版块置顶 / 3 = 全局置顶
 *   （旧站 `mod_top.htm` 的三个单选值就是 0/1/3）；
 * - 高亮 `huux_hlight`：`threads.hlight` 存颜色 `#RRGGBB`（旧站存 1–5 档位下标，
 *   本项目直接存颜色，省掉档位配置这一层）；空串 = 不高亮。
 *
 * 分工：本模块只做「校验 + 落库 + 计数」，不拼 HTML；路由在 `src/routes/admin.ts`，
 * 视图在 `src/views/admin/threads.tsx`。
 */

import type { AppDatabase } from '../db.js';
import { nowSeconds } from './schema.js';

/** 精华等级上限（旧站三级精华） */
export const DIGEST_MAX = 3;

/** 置顶值白名单：0 不置顶 / 1 版块置顶 / 3 全局置顶（旧站 `mod_top.htm` 的原值） */
export const TOP_VALUES = [0, 1, 3] as const;
export type TopValue = (typeof TOP_VALUES)[number];

/** 后台列表每页条数 */
export const MOD_LIST_PAGE_SIZE = 20;

/**
 * 标题高亮配色候选（供后台一键选色；任意 `#RRGGBB` 也可直接填）。
 *
 * 前四个对齐旧站 `huux_hlight` 线上配置值（红/蓝/绿/灰），其余是本项目补充。
 */
export const HLIGHT_PRESETS: ReadonlyArray<{ readonly color: string; readonly label: string }> = [
  { color: '#FF0000', label: '红' },
  { color: '#0000FF', label: '蓝' },
  { color: '#00AA00', label: '绿' },
  { color: '#636363', label: '灰' },
  { color: '#FF8800', label: '橙' },
  { color: '#9900CC', label: '紫' },
];

/**
 * 校验并规范化高亮颜色。
 *
 * 只接受 `#RGB` / `#RRGGBB`（CSS 十六进制），空串表示取消高亮。
 * 其它形态（颜色名、`rgb()`、`expression()`、带分号的注入尝试）一律拒绝：
 * 颜色会拼进页面 `<style>`，只让最窄的字符集通过。
 */
export function normalizeHlightColor(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return '';
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    // #abc → #AABBCC，保持页面里出现的一律是 6 位
    const [, r, g, b] = value.toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

/** 解析精华等级：0–3 的整数，其它返回 undefined */
export function parseDigest(raw: string | number | undefined): number | undefined {
  const value = typeof raw === 'number' ? raw : Number((raw ?? '').trim());
  if (!Number.isInteger(value) || value < 0 || value > DIGEST_MAX) return undefined;
  return value;
}

/** 解析置顶值：只认 0 / 1 / 3 */
export function parseTop(raw: string | number | undefined): TopValue | undefined {
  const text = typeof raw === 'number' ? String(raw) : (raw ?? '').trim();
  if (text === '') return undefined;
  const value = Number(text);
  return (TOP_VALUES as readonly number[]).includes(value) ? (value as TopValue) : undefined;
}

export interface ModApplyInput {
  readonly digest: number;
  readonly top: TopValue;
  readonly hlight: string;
  /** 标题是否加粗（对齐旧站 huux_hlight 的 `hlight_sNw: 700`） */
  readonly hlightBold?: boolean | undefined;
}

export type ModResult =
  | { ok: true; tid: number; digest: number; top: number; hlight: string; hlightBold: number }
  | { ok: false; error: string };

interface ThreadModRow {
  tid: number;
  uid: number;
  digest: number;
  top: number;
  hlight: string;
  hlight_bold: number;
}

/** 解析「加粗」提交值：'1'/'on'/'true' → true；'0'/'off'/'' → false；其它 undefined */
export function parseBold(raw: string | boolean | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') return raw;
  const value = raw.trim().toLowerCase();
  if (value === '' || value === '0' || value === 'off' || value === 'false') return false;
  if (value === '1' || value === 'on' || value === 'true') return true;
  return undefined;
}

/**
 * 应用一条主题的运营属性（精华 / 置顶 / 高亮）。
 *
 * 计数规则照旧站：精华从 0→非 0 时作者 `digests` +1；0→3 或多级间切换只影响 `digests_3`；
 * 非 0→0 时 `digests` -1。所有计数用 `MAX(0, x)` 兜底，避免历史脏数据把计数写成负数。
 */
export function applyThreadMod(db: AppDatabase, tid: number, input: ModApplyInput): ModResult {
  const digest = parseDigest(input.digest);
  if (digest === undefined) return { ok: false, error: '精华等级只能是 0–3' };
  const top = parseTop(input.top);
  if (top === undefined) return { ok: false, error: '置顶只能是 0（否）/ 1（版块）/ 3（全局）' };
  // 高亮值兼容旧库遗留数据：`'0'` = 旧站未高亮（归一为空串），`'1'..'5'` = 旧站档位
  // （原样保留，渲染层按 highlight.conf 解释），其余只认 #RGB / #RRGGBB。
  // 这一步不做兼容的话，任何对旧主题的精华/置顶操作都会因 before.hlight 是数字而失败。
  const rawHlight = (input.hlight ?? '').trim();
  const normalizedHlight = normalizeHlightColor(rawHlight);
  let hlight: string;
  if (normalizedHlight !== null) {
    hlight = normalizedHlight;
  } else if (/^[1-5]$/.test(rawHlight)) {
    hlight = rawHlight;
  } else if (rawHlight === '0') {
    hlight = '';
  } else {
    return { ok: false, error: '高亮颜色只能是 #RGB 或 #RRGGBB' };
  }

  const bold = input.hlightBold === true ? 1 : 0;
  const before = db
    .prepare('SELECT tid, uid, digest, top, hlight, hlight_bold FROM threads WHERE tid = ?')
    .get(tid) as ThreadModRow | undefined;
  if (before === undefined) return { ok: false, error: '主题不存在' };

  const run = db.transaction(() => {
    db.prepare('UPDATE threads SET digest = ?, top = ?, hlight = ?, hlight_bold = ? WHERE tid = ?').run(
      digest,
      top,
      hlight,
      bold,
      tid,
    );

    const wasDigest = before.digest > 0;
    const isDigest = digest > 0;
    if (before.uid > 0 && wasDigest !== isDigest) {
      const delta = isDigest ? 1 : -1;
      db.prepare('UPDATE users SET digests = MAX(0, digests + ?) WHERE uid = ?').run(delta, before.uid);
    }
    // 三级精华单独计数：只在 3 与非 3 之间跨越时增减
    const was3 = before.digest === 3;
    const is3 = digest === 3;
    if (before.uid > 0 && was3 !== is3) {
      db.prepare('UPDATE users SET digests_3 = MAX(0, digests_3 + ?) WHERE uid = ?').run(is3 ? 1 : -1, before.uid);
    }
  });
  run();

  return { ok: true, tid, digest, top, hlight, hlightBold: bold };
}

export interface ModThreadRow {
  tid: number;
  fid: number;
  subject: string;
  username: string;
  create_date: number;
  last_date: number;
  posts: number;
  digest: number;
  top: number;
  hlight: string;
  hlight_bold: number;
  forumName: string;
}

export interface ModThreadPage {
  threads: ModThreadRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}

export type ModFilter = 'all' | 'digest' | 'top' | 'hlight';

/** 解析后台筛选参数 */
export function parseModFilter(raw: string | undefined): ModFilter {
  return raw === 'digest' || raw === 'top' || raw === 'hlight' ? raw : 'all';
}

const MOD_FILTER_SQL: Readonly<Record<ModFilter, string>> = {
  all: '',
  digest: 'WHERE t.digest > 0',
  top: 'WHERE t.top > 0',
  hlight: "WHERE t.hlight <> ''",
};

/** 后台主题运营列表：置顶在前，再按最后回复倒序 */
export function listModThreads(db: AppDatabase, filter: ModFilter, page: number): ModThreadPage {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const where = MOD_FILTER_SQL[filter];

  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM threads t ${where}`).get() as { n: number } | undefined;
  const total = totalRow?.n ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / MOD_LIST_PAGE_SIZE);

  const threads = db
    .prepare(
      `SELECT t.tid, t.fid, t.subject, t.create_date, t.last_date, t.posts,
              t.digest, t.top, t.hlight, t.hlight_bold,
              COALESCE(u.username, '') AS username,
              COALESCE(f.name, '') AS forumName
         FROM threads t
         LEFT JOIN users u ON u.uid = t.uid
         LEFT JOIN forums f ON f.fid = t.fid
         ${where}
        ORDER BY t.top DESC, t.last_date DESC, t.tid DESC
        LIMIT ? OFFSET ?`,
    )
    .all(MOD_LIST_PAGE_SIZE, (safePage - 1) * MOD_LIST_PAGE_SIZE) as ModThreadRow[];

  return { threads, total, page: safePage, pageCount, pageSize: MOD_LIST_PAGE_SIZE };
}

/** 后台概览用的运营统计 */
export function countModStats(db: AppDatabase): { digests: number; topThreads: number; hlights: number } {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM threads WHERE digest > 0) AS digests,
         (SELECT COUNT(*) FROM threads WHERE top > 0) AS topThreads,
         (SELECT COUNT(*) FROM threads WHERE hlight <> '') AS hlights`,
    )
    .get() as { digests: number; topThreads: number; hlights: number } | undefined;
  return { digests: row?.digests ?? 0, topThreads: row?.topThreads ?? 0, hlights: row?.hlights ?? 0 };
}

/**
 * 高亮样式的统一取值（前台列表与帖子页共用）。
 *
 * 旧值兼容：`threads.hlight` 在历史数据里可能还留着旧插件的档位数字（'1'–'5'），
 * 这些值不是合法颜色，`normalizeHlightColor` 会拒掉，前台按「未高亮」处理，
 * 由后台重新选色后覆盖。
 */
export function hlightOf(thread: { hlight?: string | undefined }): string {
  return normalizeHlightColor(thread.hlight) ?? '';
}

/** 写入时间戳的统一入口（测试里可替换） */
export function stampNow(): number {
  return nowSeconds();
}

/** 修改记录（applied/failed 只存结果与原因，不含帖子正文） */
export interface ModChangeLog {
  readonly tids: number[];
  readonly result: 'applied' | 'failed';
  readonly reason?: string | undefined;
}

/**
 * 批量应用运营属性（后台「批量操作」用）。
 *
 * 逐条独立提交：单条失败不影响其它条，返回失败条数与第一条失败原因。
 * 上限 200 条，防止一次提交把进程拖死。
 */
export function applyThreadModBatch(
  db: AppDatabase,
  tids: readonly number[],
  patch: {
    readonly digest?: number;
    readonly top?: TopValue;
    readonly hlight?: string;
    readonly hlightBold?: boolean;
  },
): { ok: boolean; applied: number; failed: number; error?: string } {
  if (tids.length === 0) return { ok: false, applied: 0, failed: 0, error: '请先选择主题' };
  if (tids.length > 200) return { ok: false, applied: 0, failed: 0, error: '一次最多修改 200 条' };

  let applied = 0;
  let failed = 0;
  let firstError: string | undefined;
  for (const tid of tids) {
    const current = db
      .prepare('SELECT digest, top, hlight, hlight_bold FROM threads WHERE tid = ?')
      .get(tid) as { digest: number; top: number; hlight: string; hlight_bold: number } | undefined;
    if (current === undefined) {
      failed += 1;
      firstError ??= `主题 ${tid} 不存在`;
      continue;
    }
    const result = applyThreadMod(db, tid, {
      digest: patch.digest ?? current.digest,
      top: patch.top ?? (current.top as TopValue),
      hlight: patch.hlight ?? current.hlight,
      hlightBold: patch.hlightBold ?? current.hlight_bold === 1,
    });
    if (result.ok) {
      applied += 1;
    } else {
      failed += 1;
      firstError ??= result.error;
    }
  }
  return { ok: failed === 0, applied, failed, ...(firstError === undefined ? {} : { error: firstError }) };
}
