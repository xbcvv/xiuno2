/**
 * v1.0.20 需求测试（用户 2026-12-26：「帖子的精华、置顶（全局置顶、版块置顶）、加粗、变色等等，
 * 参考原 xiuno 进行完善」）。
 *
 * 覆盖四类主题运营属性：
 * 1. 精华（`xn_digest`）：`threads.digest` 0–3，前台列表 / 帖子页显示对应等级图标，作者 `digests` /
 *    `digests_3` 计数同步；
 * 2. 置顶（`mod_top`）：`threads.top` 0 / 1 版块置顶 / 3 全局置顶，列表图标与排序；
 * 3. 标题高亮（`huux_hlight`）：`threads.hlight` 存 `#RRGGBB` 颜色，前台内联上色，受总开关控制；
 * 4. 后台「主题运营」页面的校验与越权防护。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import {
  applyThreadMod,
  applyThreadModBatch,
  countModStats,
  listModThreads,
  normalizeHlightColor,
  parseBold,
  parseDigest,
  parseTop,
} from '../src/admin/thread-mods.js';
import {
  hlightInlineStyle,
  resolveHlight,
  digestIconClass,
  topIconClass,
  topTitle,
} from '../src/views/utils.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 造一个作者 + 两个版块 + 若干主题 */
function seed(): { uid: number; tids: number[] } {
  env.db.prepare("INSERT INTO forums (fid, name, visible, icon) VALUES (1, '实用收藏', 1, '')").run();
  env.db.prepare("INSERT INTO forums (fid, name, visible, icon) VALUES (2, '办公', 1, '')").run();
  const info = env.db
    .prepare("INSERT INTO users (gid, email, username, password_hash, password_algo, create_date) VALUES (1, 'a@e.com', 'alice', 'x', 'scrypt', 0)")
    .run();
  const uid = Number(info.lastInsertRowid);
  const tids: number[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const row = env.db
      .prepare('INSERT INTO threads (fid, uid, subject, create_date, last_date, posts) VALUES (?, ?, ?, ?, ?, 1)')
      .run(i <= 2 ? 1 : 2, uid, `主题 ${i}`, 1000 + i, 1000 + i);
    tids.push(Number(row.lastInsertRowid));
  }
  return { uid, tids };
}

function userDigests(uid: number): { digests: number; digests_3: number } {
  return env.db.prepare('SELECT digests, digests_3 FROM users WHERE uid = ?').get(uid) as {
    digests: number;
    digests_3: number;
  };
}

describe('normalizeHlightColor / parseTop / parseDigest', () => {
  it('高亮只放行 #RGB / #RRGGBB，空串表示取消', () => {
    expect(normalizeHlightColor('')).toBe('');
    expect(normalizeHlightColor('#ff0000')).toBe('#FF0000');
    expect(normalizeHlightColor('#abc')).toBe('#AABBCC');
    expect(normalizeHlightColor('red')).toBeNull();
    expect(normalizeHlightColor('rgb(1,2,3)')).toBeNull();
    expect(normalizeHlightColor('#ff0000;}body{display:none')).toBeNull();
    expect(normalizeHlightColor('#ff00')).toBeNull();
  });

  it('置顶只认 0 / 1 / 3', () => {
    expect(parseTop('0')).toBe(0);
    expect(parseTop('1')).toBe(1);
    expect(parseTop('3')).toBe(3);
    expect(parseTop('2')).toBeUndefined();
    expect(parseTop('9')).toBeUndefined();
    expect(parseTop('')).toBeUndefined();
  });

  it('加粗提交值解析', () => {
    expect(parseBold('1')).toBe(true);
    expect(parseBold('on')).toBe(true);
    expect(parseBold('0')).toBe(false);
    expect(parseBold('')).toBe(false);
    expect(parseBold(undefined)).toBeUndefined();
    expect(parseBold('maybe')).toBeUndefined();
  });

  it('精华等级 0–3', () => {
    expect(parseDigest('0')).toBe(0);
    expect(parseDigest('3')).toBe(3);
    expect(parseDigest('4')).toBeUndefined();
    expect(parseDigest('-1')).toBeUndefined();
    expect(parseDigest('1.5')).toBeUndefined();
  });
});

describe('applyThreadMod：精华 / 置顶 / 高亮落库 + 计数', () => {
  it('设置精华会累加作者 digests，取消再减回去（不为负）', () => {
    const { uid, tids } = seed();
    expect(userDigests(uid)).toEqual({ digests: 0, digests_3: 0 });

    const r1 = applyThreadMod(env.db, tids[0]!, { digest: 1, top: 0, hlight: '' });
    expect(r1.ok).toBe(true);
    expect(userDigests(uid).digests).toBe(1);

    // 升到三级：digests 不变，digests_3 +1
    applyThreadMod(env.db, tids[0]!, { digest: 3, top: 0, hlight: '' });
    expect(userDigests(uid)).toEqual({ digests: 1, digests_3: 1 });

    // 取消精华：两项都归零
    applyThreadMod(env.db, tids[0]!, { digest: 0, top: 0, hlight: '' });
    expect(userDigests(uid)).toEqual({ digests: 0, digests_3: 0 });

    // 再取消一次不会变负
    applyThreadMod(env.db, tids[0]!, { digest: 0, top: 0, hlight: '' });
    expect(userDigests(uid)).toEqual({ digests: 0, digests_3: 0 });
  });

  it('置顶 1 / 3 落库，非法值拒绝', () => {
    const { tids } = seed();
    expect(applyThreadMod(env.db, tids[1]!, { digest: 0, top: 3, hlight: '' }).ok).toBe(true);
    const row = env.db.prepare('SELECT top FROM threads WHERE tid = ?').get(tids[1]!) as { top: number };
    expect(row.top).toBe(3);

    const bad = applyThreadMod(env.db, tids[1]!, { digest: 0, top: 2 as never, hlight: '' });
    expect(bad.ok).toBe(false);
  });

  it('高亮颜色落库并规范成大写，#RGB 展开成 6 位', () => {
    const { tids } = seed();
    applyThreadMod(env.db, tids[0]!, { digest: 0, top: 0, hlight: '#0f0' });
    const row = env.db.prepare('SELECT hlight FROM threads WHERE tid = ?').get(tids[0]!) as { hlight: string };
    expect(row.hlight).toBe('#00FF00');
  });

  it('加粗与颜色一起落库，取消颜色后加粗保留为 0 由调用方决定', () => {
    const { tids } = seed();
    const r = applyThreadMod(env.db, tids[0]!, { digest: 0, top: 0, hlight: '#FF0000', hlightBold: true });
    expect(r.ok).toBe(true);
    const row = env.db.prepare('SELECT hlight, hlight_bold FROM threads WHERE tid = ?').get(tids[0]!) as {
      hlight: string;
      hlight_bold: number;
    };
    expect(row).toEqual({ hlight: '#FF0000', hlight_bold: 1 });

    // 不带 hlightBold 的调用会清掉加粗（表单未勾选＝不加粗）
    applyThreadMod(env.db, tids[0]!, { digest: 0, top: 0, hlight: '#FF0000' });
    const row2 = env.db.prepare('SELECT hlight_bold FROM threads WHERE tid = ?').get(tids[0]!) as {
      hlight_bold: number;
    };
    expect(row2.hlight_bold).toBe(0);
  });

  it('主题不存在时返回错误', () => {
    const r = applyThreadMod(env.db, 9999, { digest: 1, top: 0, hlight: '' });
    expect(r.ok).toBe(false);
  });
});

describe('listModThreads / countModStats', () => {
  it('筛选：精华 / 置顶 / 高亮', () => {
    const { tids } = seed();
    applyThreadMod(env.db, tids[0]!, { digest: 2, top: 0, hlight: '' });
    applyThreadMod(env.db, tids[1]!, { digest: 0, top: 3, hlight: '' });
    applyThreadMod(env.db, tids[2]!, { digest: 0, top: 0, hlight: '#FF0000' });

    expect(listModThreads(env.db, 'all', 1).total).toBe(4);
    expect(listModThreads(env.db, 'digest', 1).total).toBe(1);
    expect(listModThreads(env.db, 'top', 1).total).toBe(1);
    expect(listModThreads(env.db, 'hlight', 1).total).toBe(1);

    expect(countModStats(env.db)).toEqual({ digests: 1, topThreads: 1, hlights: 1 });
  });

  it('置顶优先排序', () => {
    const { tids } = seed();
    applyThreadMod(env.db, tids[3]!, { digest: 0, top: 1, hlight: '' });
    const page = listModThreads(env.db, 'all', 1);
    expect(page.threads[0]!.tid).toBe(tids[3]);
  });
});

describe('applyThreadModBatch：只改填了值的项', () => {
  it('批量设精华不影响置顶 / 高亮', () => {
    const { tids } = seed();
    applyThreadMod(env.db, tids[0]!, { digest: 0, top: 3, hlight: '#FF0000' });
    const r = applyThreadModBatch(env.db, [tids[0]!, tids[1]!], { digest: 1 });
    expect(r.ok).toBe(true);
    expect(r.applied).toBe(2);

    const row = env.db.prepare('SELECT digest, top, hlight FROM threads WHERE tid = ?').get(tids[0]!) as {
      digest: number;
      top: number;
      hlight: string;
    };
    expect(row).toEqual({ digest: 1, top: 3, hlight: '#FF0000' });
  });

  it('空选择报错；超过 200 条拒绝', () => {
    expect(applyThreadModBatch(env.db, [], { digest: 1 }).ok).toBe(false);
    const many = Array.from({ length: 201 }, (_, i) => i + 1);
    expect(applyThreadModBatch(env.db, many, { digest: 1 }).ok).toBe(false);
  });
});

describe('前台展示工具', () => {
  it('hlightInlineStyle 只对合法颜色给 style，加粗追加 font-weight:700', () => {
    expect(hlightInlineStyle('#FF0000')).toBe('color:#FF0000');
    expect(hlightInlineStyle('#abc')).toBe('color:#abc');
    expect(hlightInlineStyle('#FF0000', true)).toBe('color:#FF0000;font-weight:700');
    expect(hlightInlineStyle('1')).toBe('');
    expect(hlightInlineStyle('1', true)).toBe('');
    expect(hlightInlineStyle('red')).toBe('');
    expect(hlightInlineStyle('')).toBe('');
    expect(hlightInlineStyle(undefined)).toBe('');
  });

  it('resolveHlight：颜色直取；旧档位 1–5 按 highlight.conf 取色与字重；非法值不上色', () => {
    const legacy = [
      { color: '#FF0000', weight: 700 },
      { color: '#0000FF', weight: 700 },
      { color: '#00FF00', weight: 400 },
      { color: '#636363', weight: 700 },
      { color: '#337AB7', weight: 400 },
    ];
    expect(resolveHlight('#00AA00', 1, legacy)).toEqual({ color: '#00AA00', bold: true });
    expect(resolveHlight('#00AA00', 0, legacy)).toEqual({ color: '#00AA00', bold: false });
    // 旧站线上数据：tid 5/7 的 hlight='1' → 1 档 #FF0000 且 700 粗体
    expect(resolveHlight('1', 0, legacy)).toEqual({ color: '#FF0000', bold: true });
    expect(resolveHlight('3', 0, legacy)).toEqual({ color: '#00FF00', bold: false });
    expect(resolveHlight('0', 0, legacy)).toEqual({ color: '', bold: false });
    expect(resolveHlight('9', 0, legacy)).toEqual({ color: '', bold: false });
    expect(resolveHlight('1', 0, undefined)).toEqual({ color: '', bold: false });
    expect(resolveHlight('javascript:alert(1)', 0, legacy)).toEqual({ color: '', bold: false });
  });

  it('精华 / 置顶图标类名映射', () => {
    expect(digestIconClass(0)).toBe('');
    expect(digestIconClass(1)).toBe('icon-digest-1');
    expect(digestIconClass(3)).toBe('icon-digest-3');
    expect(digestIconClass(5)).toBe('icon-digest-3');
    expect(topIconClass(0)).toBe('');
    expect(topIconClass(1)).toBe('icon-top-1');
    expect(topIconClass(3)).toBe('icon-top-3');
    expect(topTitle(1)).toBe('版块置顶');
    expect(topTitle(3)).toBe('全局置顶');
  });
});

describe('后台「主题运营」页面与接口', () => {
  it('未登录访问 /admin/threads/mods 跳登录', async () => {
    const client = new TestClient(env);
    const res = await client.get('/admin/threads/mods');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('管理员登录后能打开列表并看到主题', async () => {
    const { client } = await setupFirstAdmin(env);
    const { tids } = seed();
    applyThreadMod(env.db, tids[0]!, { digest: 3, top: 3, hlight: '#FF0000' });
    const res = await client.get('/admin/threads/mods');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('主题运营');
    expect(html).toContain('全局置顶');
    expect(html).toContain('#FF0000');
  });

  it('v1.0.24：单条「管理」用弹窗（modal）而不是行内卡片', async () => {
    const { client } = await setupFirstAdmin(env);
    const res = await client.get('/admin/threads/mods');
    const html = await res.text();
    expect(html).toContain('id="mods-single-modal"');
    expect(html).toContain('mods-single-modal-backdrop');
    expect(html).toContain('data-mod-edit');
    expect(html).toContain('data-hlight-target="single"');
    // 行内卡片已撤掉
    expect(html).not.toContain('id="mods-single"');
  });

  it('批量接口：无 CSRF 拒绝，有 CSRF 落库', async () => {
    const { client } = await setupFirstAdmin(env);
    const { tids } = seed();

    // 先取 token：primeCsrf 会重置 CSRF cookie
    const token = await client.primeCsrf('/admin/threads/mods');
    const noCsrf = await client.post('/admin/threads/mods/batch', { tids: String(tids[0]), digest: '2' });
    expect(noCsrf.status).toBe(403);

    // 勾选框提交的是多个同名 `tids` 字段，测试里同样重复 append（TestClient.post 只支持单值）
    const body = new URLSearchParams();
    body.append('_csrf', token);
    body.append('tids', String(tids[0]));
    body.append('tids', String(tids[1]));
    body.append('digest', '2');
    body.append('top', '');
    body.append('hlight', '');
    const ok = await client.request('/admin/threads/mods/batch', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/html',
        origin: 'http://localhost',
      },
      body: body.toString(),
    });
    expect(ok.status).toBe(302);
    const rows = env.db.prepare('SELECT digest FROM threads WHERE tid IN (?, ?)').all(tids[0]!, tids[1]!) as Array<{
      digest: number;
    }>;
    expect(rows.every((r) => r.digest === 2)).toBe(true);
  });

  it('单条接口：非法置顶值回显错误，不写库', async () => {
    const { client } = await setupFirstAdmin(env);
    const { tids } = seed();
    const token = await client.primeCsrf('/admin/threads/mods');
    const res = await client.post('/admin/threads/mods', {
      _csrf: token,
      tid: String(tids[0]),
      digest: '1',
      top: '2',
      hlight: '',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('置顶只能是 0 / 1 / 3');
    const row = env.db.prepare('SELECT digest FROM threads WHERE tid = ?').get(tids[0]!) as { digest: number };
    expect(row.digest).toBe(0);
  });

  it('单条接口：正常保存精华 + 置顶 + 高亮', async () => {
    const { client } = await setupFirstAdmin(env);
    const { tids } = seed();
    const token = await client.primeCsrf('/admin/threads/mods');
    const res = await client.post('/admin/threads/mods', {
      _csrf: token,
      tid: String(tids[2]),
      digest: '3',
      top: '1',
      hlight: '#0a0',
      filter: 'all',
      page: '1',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT digest, top, hlight FROM threads WHERE tid = ?').get(tids[2]!) as {
      digest: number;
      top: number;
      hlight: string;
    };
    expect(row).toEqual({ digest: 3, top: 1, hlight: '#00AA00' });
  });
});
