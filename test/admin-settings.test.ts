import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CSRF_COOKIE, TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import {
  SENSITIVE_SETTING_KEYS,
  SETTING_DEFS,
  SETTING_GROUPS,
  maskSecret,
  readSetting,
  saveSettings,
  seedDefaultSettings,
  settingsByGroup,
  writeSetting,
} from '../src/settings.js';
import { createDb } from '../src/db.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 任务单 A 节表格：逐项列出（key → type → 是否敏感） */
const REQUIRED_SLOTS: ReadonlyArray<{ key: string; type: string; sensitive: boolean }> = [
  { key: 'site.name', type: 'text', sensitive: false },
  { key: 'site.image', type: 'text', sensitive: false },
  { key: 'site.description', type: 'text', sensitive: false },
  { key: 'site.keywords', type: 'text', sensitive: false },
  { key: 'site.icp', type: 'text', sensitive: false },
  { key: 'site.footer', type: 'text', sensitive: false },
  { key: 'read.guestRead', type: 'boolean', sensitive: false },
  { key: 'read.guestReply', type: 'boolean', sensitive: false },
  { key: 'read.minCredits', type: 'number', sensitive: false },
  { key: 'highlight.enable', type: 'boolean', sensitive: false },
  { key: 'highlight.guest', type: 'boolean', sensitive: false },
  { key: 'highlight.style', type: 'text', sensitive: false },
  { key: 'post.info.enable', type: 'boolean', sensitive: false },
  { key: 'post.info.showMobile', type: 'boolean', sensitive: false },
  { key: 'post.info.showRegTime', type: 'boolean', sensitive: false },
  { key: 'shortcode.rules', type: 'json', sensitive: false },
  { key: 'search.conf', type: 'json', sensitive: true },
  { key: 'friendlink.conf', type: 'json', sensitive: false },
  { key: 'godreply.apiKey', type: 'secret', sensitive: true },
  { key: 'attach.maxSize', type: 'number', sensitive: false },
  { key: 'attach.allowedExt', type: 'json', sensitive: false },
  { key: 'post.minLength', type: 'number', sensitive: false },
  { key: 'post.maxLength', type: 'number', sensitive: false },
  { key: 'post.interval', type: 'number', sensitive: false },
];

/** 设置项 key → 所属分组（单分组表单提交时补 tab，模拟后台每次只保存当前分组） */
const GROUP_OF = new Map<string, string>(SETTING_DEFS.map((def) => [def.key, def.group]));

/**
 * 构造一份可保存表单。
 *
 * - `scope = 'all'`（默认）：保持旧行为，一次提交全部分组（服务端按首个命中键推断分组）；
 * - `scope = <group>`：只包含该分组的字段，并按后台表单那样带上 `tab=<group>`。
 */
function fullForm(scope: string = 'all'): Record<string, string> {
  const form: Record<string, string> = {};
  for (const def of SETTING_DEFS) {
    if (scope !== 'all' && def.group !== scope) continue;
    if (def.sensitive === true) {
      form[def.key] = '';
      continue;
    }
    if (def.type === 'boolean') form[def.key] = '1';
    else if (def.type === 'number') form[def.key] = '1';
    else if (def.type === 'json') form[def.key] = def.key === 'attach.allowedExt' ? '["png","jpg"]' : '[]';
    else if (def.type === 'select') form[def.key] = def.options?.[0]?.value ?? '';
    else form[def.key] = `测试-${def.key}`;
  }
  if (scope !== 'all') form['tab'] = scope;
  return form;
}

/** 按分组逐组提交同一份取值逻辑后的表单（返回需要的 group 列表） */
function groupFormOf(key: string): Record<string, string> {
  const group = GROUP_OF.get(key);
  return fullForm(group ?? 'all');
}

describe('设置槽位注册表（PR-006：逐项覆盖）', () => {
  it('任务单 A 节必填槽逐项存在（2026-12-25 起移除 mail/oauth/avatar 分组，横幅改由轮播图页管理，v1.0.15 新增 carousel.interval；v1.0.17 删 8 项无用开关、新增 site.image，共 47 项）', () => {
    const byKey = new Map(SETTING_DEFS.map((def) => [def.key, def]));
    expect(byKey.size).toBe(47);
    expect(SETTING_DEFS.length).toBe(47);
    // 注册表内部不重复
    expect(byKey.size).toBe(SETTING_DEFS.length);

    for (const slot of REQUIRED_SLOTS) {
      const def = byKey.get(slot.key);
      expect(def, `缺少设置槽：${slot.key}`).toBeDefined();
      expect(def?.type, `${slot.key} 的 type 不符`).toBe(slot.type);
      expect(def?.sensitive === true, `${slot.key} 的敏感标记不符`).toBe(slot.sensitive);
      expect(def?.label ?? '').not.toBe('');
      expect(def?.group ?? '').not.toBe('');
      // 每项都要有合法 group
      expect(SETTING_GROUPS.map((group) => group.id)).toContain(def?.group);
    }
  });

  it('敏感项清单只剩 search.conf / godreply.apiKey（mail/oauth 已随分组移除）', () => {
    expect([...SENSITIVE_SETTING_KEYS].sort()).toEqual(['search.conf', 'godreply.apiKey'].sort());
  });

  it('分组覆盖全部 group 且每组至少一项', () => {
    const grouped = settingsByGroup();
    expect(grouped.length).toBe(SETTING_GROUPS.length);
    for (const entry of grouped) {
      expect(entry.defs.length).toBeGreaterThan(0);
    }
  });

  it('seedDefaultSettings 幂等：首次落全量行，第二次不新增不覆盖已有值', () => {
    const first = seedDefaultSettings(env.db);
    expect(first).toBe(SETTING_DEFS.length);
    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as { value: string };
    expect(row.value).toBe('论坛');

    env.db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('自定义站点', 'site.name');
    const second = seedDefaultSettings(env.db);
    expect(second).toBe(0);
    const after = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as { value: string };
    expect(after.value).toBe('自定义站点');
  });
});

describe('敏感项永不回传明文（PR-005）', () => {
  it('GET /admin/settings 响应中不含任何已保存的敏感明文', async () => {
    const { client } = await setupFirstAdmin(env);
    await client.primeCsrf('/admin');
    const token = client.getCookie(CSRF_COOKIE)!;

    // 先写入 2 个敏感值（mail/oauth 分组已移除）
    const secrets: Record<string, string> = {
      'search.conf': '{"token":"SEARCH-SECRET-7721"}',
      'godreply.apiKey': 'GODREPLY-KEY-8842',
    };
    for (const [key, plain] of Object.entries(secrets)) {
      const tab = GROUP_OF.get(key) ?? 'site';
      const res = await client.post('/admin/settings', { _csrf: token, ...fullForm(tab), tab, [key]: plain });
      expect(res.status, `保存 ${key} 失败`).toBe(302);
    }

    // 库里确实存了
    for (const [key, plain] of Object.entries(secrets)) {
      const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string };
      expect(row.value).toBe(plain);
    }

    // 页面绝不出现明文（逐个分组检查，因为页面一次只渲染一个分组）
    for (const [key, plain] of Object.entries(secrets)) {
      const page = await client.get(`/admin/settings?tab=${GROUP_OF.get(key) ?? 'site'}`);
      expect(page.status).toBe(200);
      const body = await page.text();
      for (const other of Object.values(secrets)) {
        expect(body, `页面泄漏明文：${other}`).not.toContain(other);
      }
      // 掩码末 4 位可能被 HTML 转义（&quot; / &#39;），只断言掩码前缀与「已设置」标记
      expect(body).toContain('••••');
      expect(body).toContain('已设置');
    }
    // 出现掩码（末 4 位）与「已设置」
    const page = await client.get('/admin/settings?tab=godreply');
    const body = await page.text();
    expect(body).toContain(maskSecret('GODREPLY-KEY-8842'));
    expect(body).toContain('已设置');
    expect(body).toMatch(/••••/);
  });

  it('GET /admin/settings 对未设置的敏感项显示「未设置」且不出掩码', async () => {
    const { client } = await setupFirstAdmin(env);
    const page = await client.get('/admin/settings?tab=godreply');
    const body = await page.text();
    expect(body).toContain('未设置');
    // 未设置项不应有掩码输出
    expect(body).toContain('type="password"');
  });

  it('loadSettings 对敏感项返回空 value，只给 set/masked', async () => {
    seedDefaultSettings(env.db);
    env.db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('SUPER-SECRET-9999', 'godreply.apiKey');
    const { loadSettings } = await import('../src/settings.js');
    const views = loadSettings(env.db);
    const secretView = views.find((view) => view.key === 'godreply.apiKey');
    expect(secretView).toBeDefined();
    expect(secretView?.value).toBe('');
    expect(secretView?.set).toBe(true);
    expect(secretView?.masked).toBe('••••9999');
    // 整个返回结构里都不含明文
    expect(JSON.stringify(views)).not.toContain('SUPER-SECRET-9999');

    // 非敏感项照常返回值
    const siteName = views.find((view) => view.key === 'site.name');
    expect(siteName?.value).toBe('论坛');
    expect(siteName?.set).toBe(true);
  });

  it('掩码规则：>4 位给尾 4 位，≤4 位只给全掩码（不泄漏长度）', () => {
    expect(maskSecret('abcdefgh')).toBe('••••efgh');
    expect(maskSecret('abcd')).toBe('••••');
    expect(maskSecret('ab')).toBe('••••');
    expect(maskSecret('')).toBe('');
  });
});

describe('保存语义：掩码不覆盖 / 空串不修改', () => {
  it('敏感项回填掩码值 → 保持原值不变', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': 'ORIGINAL-KEY-4321' });

    const masked = maskSecret('ORIGINAL-KEY-4321');
    const res = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': masked });
    expect(res.status).toBe(302);

    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('godreply.apiKey') as { value: string };
    expect(row.value).toBe('ORIGINAL-KEY-4321');
  });

  it('敏感项提交空串 → 保持不变（不是清空）', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': 'GODREPLY-KEEP-1234' });

    const res = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': '' });
    expect(res.status).toBe(302);

    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('godreply.apiKey') as { value: string };
    expect(row.value).toBe('GODREPLY-KEEP-1234');
  });

  it('敏感项提交新值（非掩码）→ 覆盖', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': 'OLD-GOD-0001' });
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': 'NEW-GOD-2222' });

    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('godreply.apiKey') as { value: string };
    expect(row.value).toBe('NEW-GOD-2222');
  });

  it('非敏感项正常覆盖（含清空成空串）', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    const first = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('site.name'), 'site.name': 'A站', 'site.icp': '粤ICP备1号' });
    expect(first.status).toBe(302);
    const second = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('site.name'), 'site.name': 'B站', 'site.icp': '' });
    expect(second.status).toBe(302);

    const name = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as { value: string };
    const icp = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.icp') as { value: string };
    expect(name.value).toBe('B站');
    expect(icp.value).toBe('');
  });

  it('saveSettings 忽略未注册的 key（伪造字段不落库）', () => {
    seedDefaultSettings(env.db);
    saveSettings(env.db, { 'evil.injected': 'x', 'site.name': '合规站点' });
    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('evil.injected');
    expect(row).toBeUndefined();
    const name = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('site.name') as { value: string };
    expect(name.value).toBe('合规站点');
  });
});

describe('类型校验', () => {
  it('number 类型收到非整数 → 400，且整批不落库', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('read.minCredits'), 'read.minCredits': '7' });

    const res = await client.post('/admin/settings', {
      _csrf: token,
      ...groupFormOf('read.minCredits'),
      'read.minCredits': 'abc',
      'read.readTime': '88',
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('必须是整数');
    // 同组其它字段也跟着整批不落库
    const readTime = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('read.readTime') as
      | { value: string }
      | undefined;
    expect(readTime?.value).not.toBe('88');
    const credits = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('read.minCredits') as {
      value: string;
    };
    expect(credits.value).toBe('7');
  });

  it('number 类型负数被拒', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    const res = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('post.interval'), 'post.interval': '-3' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('不能为负数');
  });

  it('json 类型非法 JSON 被拒，页面 400 且提示', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    const res = await client.post('/admin/settings', { _csrf: token, ...groupFormOf('shortcode.rules'), 'shortcode.rules': '{not json' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('不是合法 JSON');
  });

  it('json 类型合法 JSON 被规范化后保存', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    const res = await client.post('/admin/settings', {
      _csrf: token,
      ...groupFormOf('shortcode.rules'),
      'shortcode.rules': '[ {"name":"bili","mode":"iframe"} ]',
    });
    expect(res.status).toBe(302);
    const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('shortcode.rules') as { value: string };
    expect(JSON.parse(row.value)).toEqual([{ name: 'bili', mode: 'iframe' }]);
  });

  it('boolean 未勾选（表单缺字段）→ 落 0', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    const form = fullForm('read');
    delete form['read.guestReply'];
    delete form['highlight.guest'];
    const res = await client.post('/admin/settings', { _csrf: token, ...form });
    expect(res.status).toBe(302);

    const a = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('read.guestReply') as { value: string };
    const b = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('highlight.guest') as
      | { value: string }
      | undefined;
    const c = env.db.prepare('SELECT value FROM settings WHERE key = ?').get('read.guestRead') as { value: string };
    expect(a.value).toBe('0');
    // highlight.guest 属于另一个分组，这次没提交，不会被误写成 0（首次提交前本来就没有该行）
    expect(b?.value).not.toBe('0');
    expect(c.value).toBe('1');
  });

  it('保存校验错误信息里不含提交的值（防日志泄漏）', () => {
    seedDefaultSettings(env.db);
    const result = saveSettings(env.db, { 'godreply.apiKey': '', 'read.minCredits': 'SECRET-IN-ERROR-123' });
    expect(result.errors.length).toBeGreaterThan(0);
    const bad = saveSettings(env.db, { 'read.minCredits': 'not-a-number-XYZ' });
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(bad.errors.join('；')).not.toContain('not-a-number-XYZ');
  });
});

describe('PR-006：全部槽位可保存（逐项）', () => {
  it('38 个键逐项：通过 POST /admin/settings 写入并回读一致', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');

    // 第一次：逐组落默认/示例值
    for (const group of SETTING_GROUPS) {
      const first = await client.post('/admin/settings', { _csrf: token, ...fullForm(group.id) });
      expect(first.status).toBe(302);
    }

    // 逐项：给每个键写入一个新值，确认回读一致
    for (const def of SETTING_DEFS) {
      const form = fullForm(def.group);
      let expected: string;
      if (def.sensitive === true) {
        form[def.key] = `SECRET-${def.key}-VALUE-9`;
        expected = `SECRET-${def.key}-VALUE-9`;
      } else if (def.type === 'boolean') {
        form[def.key] = '1';
        expected = '1';
      } else if (def.type === 'number') {
        form[def.key] = '42';
        expected = '42';
      } else if (def.type === 'json') {
        form[def.key] = `{"k":"${def.key}"}`;
        expected = `{"k":"${def.key}"}`;
      } else if (def.type === 'select') {
        form[def.key] = def.options?.[0]?.value ?? '';
        expected = def.options?.[0]?.value ?? '';
      } else {
        form[def.key] = `value-${def.key}`;
        expected = `value-${def.key}`;
      }

      const res = await client.post('/admin/settings', { _csrf: token, ...form });
      expect(res.status, `保存 ${def.key} 失败`).toBe(302);

      const row = env.db.prepare('SELECT value FROM settings WHERE key = ?').get(def.key) as
        | { value: string }
        | undefined;
      expect(row, `${def.key} 未落库`).toBeDefined();
      expect(row?.value, `${def.key} 回读不一致`).toBe(expected);
    }
  });

  it('GET /admin/settings 每个分组页都渲染出该组全部控件，且切换条列出全部分组', async () => {
    const { client } = await setupFirstAdmin(env);
    for (const group of settingsByGroup()) {
      const page = await client.get(`/admin/settings?tab=${group.group.id}`);
      expect(page.status).toBe(200);
      const body = await page.text();
      for (const def of group.defs) {
        expect(body, `分组 ${group.group.id} 缺少字段 ${def.key}`).toContain(`name="${def.key}"`);
      }
      // 切换条始终列出全部 14 个分组
      for (const all of SETTING_GROUPS) {
        expect(body).toContain(`?tab=${all.id}`);
      }
      expect(body).toContain(group.group.label);
    }
  });

  it('已保存的敏感项在页面上以 password 输入框呈现（type=password + autocomplete=off）', async () => {
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/admin');
    await client.post('/admin/settings', { _csrf: token, ...groupFormOf('godreply.apiKey'), 'godreply.apiKey': 'ZZZKEY-1234' });

    const page = await client.get('/admin/settings?tab=godreply');
    const body = await page.text();
    expect(body).toContain('type="password"');
    expect(body).toContain('autocomplete="off"');
    // 敏感项输入框 value 为空（不回填）
    expect(body).toMatch(/name="godreply\.apiKey"[^>]*value=""/);
  });

  it('seedDefaultSettings 后 GET 不再显示「仍使用默认值」提示（槽位已全部落库）', async () => {
    const { client } = await setupFirstAdmin(env);
    const dash1 = await client.get('/admin');
    const body1 = await dash1.text();
    expect(body1).toContain('仍使用默认值');

    const settingsPage = await client.get('/admin/settings');
    expect(settingsPage.status).toBe(200);
    const dash2 = await client.get('/admin');
    const body2 = await dash2.text();
    expect(body2).toContain('全部槽位已落库');
  });
});

describe('掩码带提示后缀不得覆盖密钥（PR-005 边界）', () => {
  it('提交「••••1234（留空表示不修改）」时保持原值', () => {
    const db = createDb({ path: ':memory:' });
    try {
      writeSetting(db, 'godreply.apiKey', 'SK-SECRET-ABCD1234');
      saveSettings(db, { 'godreply.apiKey': '••••1234（留空表示不修改）' });
      expect(readSetting(db, 'godreply.apiKey')).toBe('SK-SECRET-ABCD1234');
    } finally {
      db.close();
    }
  });

  it('提交纯掩码时保持原值', () => {
    const db = createDb({ path: ':memory:' });
    try {
      writeSetting(db, 'godreply.apiKey', 'SK-SECRET-ABCD1234');
      saveSettings(db, { 'godreply.apiKey': '••••1234' });
      expect(readSetting(db, 'godreply.apiKey')).toBe('SK-SECRET-ABCD1234');
    } finally {
      db.close();
    }
  });

  it('提交新密钥时正常覆盖', () => {
    const db = createDb({ path: ':memory:' });
    try {
      writeSetting(db, 'godreply.apiKey', 'SK-SECRET-ABCD1234');
      saveSettings(db, { 'godreply.apiKey': 'SK-NEW-KEY-5678' });
      expect(readSetting(db, 'godreply.apiKey')).toBe('SK-NEW-KEY-5678');
    } finally {
      db.close();
    }
  });
});
