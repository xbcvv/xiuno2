/**
 * 前台版主接口（v1.0.23 / v1.0.24）：管理员在列表页直接做「精华 / 置顶 / 高亮 / 删除」。
 *
 * 对应旧站 `route/mod.php` 的 `?thread`（精华 / 置顶）与 `?delete`（删除），
 * 但把入口收在本项目自己的路径下，统一要求：
 * 1. 已登录且是管理员（非管理员返回 403，不是静默忽略）；
 * 2. CSRF 通过（表单带 `_csrf`）；
 * 3. 勾选的 `tids` 最多 200 条，防止一次提交把进程拖死。
 *
 * 操作完成后回到来源页（`referer` 白名单：`/` 或 `/f/<fid>`），带 `?notice=` 短代码，
 * 页面把短代码翻成中文文案，不回显任意字符串。
 */

import type { Hono } from 'hono';
import type { AppDatabase } from '../db.js';
import { makeRequireCsrf } from '../middleware.js';
import { sessionUserFromRequest } from '../session.js';
import { getThread } from '../repo.js';
import {
  applyThreadMod,
  normalizeHlightColor,
  parseBold,
  parseDigest,
  parseTop,
  type TopValue,
} from '../admin/thread-mods.js';
import { deleteThread } from '../post-write.js';
import { renderErrorPage } from './shared.js';
import { attachAbsolutePath } from '../attach.js';
import { unlinkSync } from 'node:fs';

/** 单次提交允许的最大勾选数（与后台批量一致） */
export const MODERATOR_MAX_TIDS = 200;

/**
 * 从缓存的原始表单文本里取全部 `tids`（同名多值）。
 *
 * 不能用 `readForm()`：它按 `all: false` 解析，多值字段只剩最后一个。
 */
export function readTids(rawForm: string): number[] {
  const values = new URLSearchParams(rawForm)
    .getAll('tids')
    .map((raw) => Number(raw.trim()))
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  return [...new Set(values)];
}

/**
 * 回到来源页：只接受首页与版块页，其它（含空）一律回首页。
 *
 * 自己拼 URL 而不是照抄 `Referer`，避免把攻击者可控的地址写进 Location。
 */
export function moderatorReturnPath(referer: string | undefined, fallbackFid: number | undefined): string {
  const base = fallbackFid === undefined ? '/' : `/f/${fallbackFid}`;
  if (referer === undefined) return base;
  const text = referer.trim();
  const forumMatch = /^\/f\/(\d+)$/.exec(text);
  if (forumMatch !== null) return `/f/${Number(forumMatch[1])}`;
  const threadMatch = /^\/t\/(\d+)$/.exec(text);
  if (threadMatch !== null) return `/t/${Number(threadMatch[1])}`;
  if (text === '/') return '/';
  return base;
}

/** 表单里隐藏的 `fid`（版块页才有），用于 `referer` 缺失时回到正确的版块 */
function fidOf(form: Readonly<Record<string, string>>): number | undefined {
  const raw = (form['fid'] ?? '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export function registerModeratorRoutes(app: Hono, db: AppDatabase, dataDir?: string | undefined): void {
  const removeFiles = (filenames: readonly string[]): void => {
    if (dataDir === undefined) return;
    for (const filename of filenames) {
      const absolute = attachAbsolutePath(dataDir, filename);
      if (absolute === undefined) continue;
      try {
        unlinkSync(absolute);
      } catch {
        /* 文件已不存在：不影响数据库结果 */
      }
    }
  };

  /* 精华 / 置顶：`digest` 与 `top` 都可以只提交其中一个 */
  app.post('/moderator/thread', makeRequireCsrf(), (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return c.redirect('/login', 302);
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以设置精华与置顶。');

    const form = (c.get('formBody') ?? {}) as Readonly<Record<string, string>>;
    const tids = readTids(c.get('formRaw') ?? '');
    if (tids.length === 0) return renderErrorPage(c, db, 400, '请先勾选要操作的主题。');
    if (tids.length > MODERATOR_MAX_TIDS) {
      return renderErrorPage(c, db, 400, `一次最多操作 ${MODERATOR_MAX_TIDS} 条主题。`);
    }

    // 工具栏是一条表单里放多个下拉：必须只应用被点击按钮对应的字段，
    // 否则点「精华」时旁边的置顶下拉会顺带把已有置顶清成 0。
    const op = (form['op'] ?? '').trim();
    if (op !== 'digest' && op !== 'top') return renderErrorPage(c, db, 400, '请从工具栏选择要执行的操作。');

    const digest = op === 'digest' ? parseDigest((form['digest'] ?? '').trim()) : undefined;
    const top = op === 'top' ? parseTop((form['top'] ?? '').trim()) : undefined;
    if (op === 'digest' && digest === undefined) return renderErrorPage(c, db, 400, '精华等级只能是 0–3。');
    if (op === 'top' && top === undefined) return renderErrorPage(c, db, 400, '置顶值只能是 0 / 1 / 3。');

    let failed = 0;
    for (const tid of tids) {
      const before = db
        .prepare('SELECT digest, top, hlight, hlight_bold FROM threads WHERE tid = ?')
        .get(tid) as { digest: number; top: number; hlight: string; hlight_bold: number } | undefined;
      if (before === undefined) {
        failed += 1;
        continue;
      }
      const result = applyThreadMod(db, tid, {
        digest: digest ?? before.digest,
        top: (top ?? before.top) as TopValue,
        hlight: before.hlight,
        hlightBold: before.hlight_bold === 1,
      });
      if (!result.ok) failed += 1;
    }

    if (failed === tids.length) return renderErrorPage(c, db, 400, '所选主题都不存在或无法修改。');

    return c.redirect(`${moderatorReturnPath(form['referer'], fidOf(form))}?notice=${op}`, 302);
  });

  /**
   * 「管理」弹窗提交（v1.0.24）：精华 / 置顶 / 标题颜色 / 加粗一次多字段写。
   *
   * 两种入口共用这一条接口：
   * - 列表行「管理」：带 `tid`，字段是带出的当前值，等同整体覆盖；
   * - 工具栏「管理」：带多个 `tids`，字段留空 = 不修改（与后台批量口径一致），至少要改一项。
   */
  app.post('/moderator/manage', makeRequireCsrf(), (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return c.redirect('/login', 302);
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以设置精华、置顶与标题样式。');

    const form = (c.get('formBody') ?? {}) as Readonly<Record<string, string>>;
    const singleTid = /^[1-9]\d*$/.test((form['tid'] ?? '').trim()) ? Number(form['tid']) : undefined;
    const tids = singleTid === undefined ? readTids(c.get('formRaw') ?? '') : [singleTid];
    if (tids.length === 0) return renderErrorPage(c, db, 400, '请先勾选要操作的主题。');
    if (tids.length > MODERATOR_MAX_TIDS) {
      return renderErrorPage(c, db, 400, `一次最多操作 ${MODERATOR_MAX_TIDS} 条主题。`);
    }

    const patch: { digest?: number; top?: TopValue; hlight?: string; hlightBold?: boolean } = {};
    const digestRaw = (form['digest'] ?? '').trim();
    if (digestRaw !== '') {
      const digest = parseDigest(digestRaw);
      if (digest === undefined) return renderErrorPage(c, db, 400, '精华等级只能是 0–3。');
      patch.digest = digest;
    }
    const topRaw = (form['top'] ?? '').trim();
    if (topRaw !== '') {
      const top = parseTop(topRaw);
      if (top === undefined) return renderErrorPage(c, db, 400, '置顶值只能是 0 / 1 / 3。');
      patch.top = top;
    }
    // 标题颜色留空 = 不修改；「清除」按钮显式提交 `hlight_clear=1` 才会清成空串
    const hlightRaw = (form['hlight'] ?? '').trim();
    if (hlightRaw !== '') {
      const color = normalizeHlightColor(hlightRaw);
      if (color === null || color === '') return renderErrorPage(c, db, 400, '标题颜色只能是 #RGB 或 #RRGGBB。');
      patch.hlight = color;
    } else if (singleTid !== undefined || (form['hlight_clear'] ?? '').trim() === '1') {
      patch.hlight = '';
    }
    const boldRaw = (form['hlight_bold'] ?? '').trim();
    if (boldRaw !== '') {
      const bold = parseBold(boldRaw);
      if (bold === undefined) return renderErrorPage(c, db, 400, '加粗取值只能是 0 或 1。');
      patch.hlightBold = bold;
    }

    if (
      patch.digest === undefined &&
      patch.top === undefined &&
      patch.hlight === undefined &&
      patch.hlightBold === undefined
    ) {
      return renderErrorPage(c, db, 400, '至少要修改一项（精华 / 置顶 / 标题颜色 / 加粗）。');
    }

    let failed = 0;
    let applied = 0;
    for (const tid of tids) {
      const before = db
        .prepare('SELECT digest, top, hlight, hlight_bold FROM threads WHERE tid = ?')
        .get(tid) as { digest: number; top: number; hlight: string; hlight_bold: number } | undefined;
      if (before === undefined) {
        failed += 1;
        continue;
      }
      const result = applyThreadMod(db, tid, {
        digest: patch.digest ?? before.digest,
        top: (patch.top ?? before.top) as TopValue,
        hlight: patch.hlight ?? before.hlight,
        hlightBold: patch.hlightBold ?? before.hlight_bold === 1,
      });
      if (result.ok) applied += 1;
      else failed += 1;
    }
    if (applied === 0) return renderErrorPage(c, db, 400, '所选主题都不存在或无法修改。');

    return c.redirect(`${moderatorReturnPath(form['referer'], fidOf(form))}?notice=managed`, 302);
  });

  /* 关闭 / 打开回复（旧站 mod_close：`threads.closed` = 0/1） */
  app.post('/moderator/close', makeRequireCsrf(), (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return c.redirect('/login', 302);
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以关闭主题。');

    const form = (c.get('formBody') ?? {}) as Readonly<Record<string, string>>;
    const tids = readTids(c.get('formRaw') ?? '');
    if (tids.length === 0) return renderErrorPage(c, db, 400, '请先勾选要操作的主题。');
    if (tids.length > MODERATOR_MAX_TIDS) {
      return renderErrorPage(c, db, 400, `一次最多操作 ${MODERATOR_MAX_TIDS} 条主题。`);
    }

    const closeRaw = (form['closed'] ?? '').trim();
    const closed = closeRaw === '1' || closeRaw === 'on' ? 1 : closeRaw === '0' || closeRaw === 'off' ? 0 : undefined;
    if (closed === undefined) return renderErrorPage(c, db, 400, '关闭状态只能是 0 或 1。');

    let changed = 0;
    for (const tid of tids) {
      const info = db.prepare('UPDATE threads SET closed = ? WHERE tid = ?').run(closed, tid);
      changed += Number(info.changes);
    }
    if (changed === 0) return renderErrorPage(c, db, 400, '所选主题都不存在或无法修改。');

    return c.redirect(`${moderatorReturnPath(form['referer'], fidOf(form))}?notice=${closed === 1 ? 'closed' : 'opened'}`, 302);
  });

  /* 移动版块（旧站 mod_move：`threads.fid` 改为目标版块；计数是实时 COUNT，无需回滚） */
  app.post('/moderator/move', makeRequireCsrf(), (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return c.redirect('/login', 302);
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以移动主题。');

    const form = (c.get('formBody') ?? {}) as Readonly<Record<string, string>>;
    const tids = readTids(c.get('formRaw') ?? '');
    if (tids.length === 0) return renderErrorPage(c, db, 400, '请先勾选要移动的主题。');
    if (tids.length > MODERATOR_MAX_TIDS) {
      return renderErrorPage(c, db, 400, `一次最多移动 ${MODERATOR_MAX_TIDS} 条主题。`);
    }

    const newfidRaw = (form['newfid'] ?? '').trim();
    if (!/^\d+$/.test(newfidRaw)) return renderErrorPage(c, db, 400, '请选择要移动到的版块。');
    const newfid = Number(newfidRaw);
    const target = db.prepare('SELECT fid FROM forums WHERE fid = ?').get(newfid) as { fid: number } | undefined;
    if (target === undefined) return renderErrorPage(c, db, 400, '目标版块不存在。');

    let changed = 0;
    for (const tid of tids) {
      const info = db.prepare('UPDATE threads SET fid = ? WHERE tid = ? AND fid <> ?').run(newfid, tid, newfid);
      changed += Number(info.changes);
    }
    if (changed === 0) return renderErrorPage(c, db, 400, '所选主题都不存在或已在目标版块。');

    return c.redirect(`${moderatorReturnPath(form['referer'], fidOf(form))}?notice=moved`, 302);
  });

  /* 批量删除：每条都走 `deleteThread()`，计数与附件口径与单条删除一致 */
  app.post('/moderator/delete', makeRequireCsrf(), (c) => {
    const user = sessionUserFromRequest(db, c);
    if (user === undefined) return c.redirect('/login', 302);
    if (!user.isAdmin) return renderErrorPage(c, db, 403, '只有管理员可以删除主题。');

    const form = (c.get('formBody') ?? {}) as Readonly<Record<string, string>>;
    const tids = readTids(c.get('formRaw') ?? '');
    if (tids.length === 0) return renderErrorPage(c, db, 400, '请先勾选要删除的主题。');
    if (tids.length > MODERATOR_MAX_TIDS) {
      return renderErrorPage(c, db, 400, `一次最多删除 ${MODERATOR_MAX_TIDS} 条主题。`);
    }

    let removed = 0;
    for (const tid of tids) {
      if (getThread(db, tid) === undefined) continue;
      const result = deleteThread(db, { user, tid });
      if (!result.ok) continue;
      if (result.files !== undefined) removeFiles(result.files.filenames);
      removed += 1;
    }
    if (removed === 0) return renderErrorPage(c, db, 400, '所选主题都不存在或无法删除。');

    return c.redirect(`${moderatorReturnPath(form['referer'], fidOf(form))}?notice=deleted`, 302);
  });
}
