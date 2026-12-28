/**
 * 设置中心：注册表 + 存取 + 校验。
 *
 * 铁律（TASK-XIUNO2-004 A 节 / PR-005 / PR-006）：
 * 1. `SETTING_DEFS` 是唯一的设置项清单，后台表单、保存校验、读接口都从它派生；
 * 2. `sensitive: true` 的项**永不回传明文**：读接口只给 `{ set, masked }`；
 * 3. 写接口收到「与当前掩码相同」的值视为「不修改」；
 * 4. 所有 `settings` 表读写只经过本模块，路由/视图不得直接写 SQL。
 */

import { createHash } from 'node:crypto';
import type { AppDatabase } from './db.js';
import { nowSeconds } from './admin/schema.js';

/** 设置项类型 */
export type SettingType = 'text' | 'textarea' | 'number' | 'boolean' | 'json' | 'secret' | 'select';

/** 设置分组（展示顺序即数组顺序） */
export interface SettingGroup {
  /** 分组标识（表单里用于 fieldset 的 name） */
  readonly id: string;
  /** 分组标题 */
  readonly label: string;
}

export const SETTING_GROUPS: readonly SettingGroup[] = [
  { id: 'site', label: '站点' },
  { id: 'read', label: '阅读权限' },
  { id: 'highlight', label: '高亮' },
  { id: 'post-info', label: '帖子信息' },
  { id: 'shortcode', label: '短代码' },
  { id: 'search', label: '搜索' },
  { id: 'friendlink', label: '友链' },
  { id: 'godreply', label: '神回复' },
  { id: 'carousel', label: '轮播与横幅' },
  { id: 'attach', label: '附件' },
  { id: 'post', label: '发帖' },
] as const;

export interface SettingDef {
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly type: SettingType;
  readonly sensitive?: boolean;
  readonly default: string;
  /** 输入提示（placeholder），不参与存储 */
  readonly hint?: string;
  /** select 类型的候选项（value 入库，label 展示） */
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

/** 附件默认允许扩展名（JSON 数组字符串） */
const DEFAULT_ATTACH_EXT = '["jpg","jpeg","png","gif","webp","zip","rar","7z","pdf","doc","docx","xls","xlsx","txt"]';

/**
 * 设置项注册表：逐项覆盖 MIGRATION_MAP 第四节 + TASK 单 A 节表格。
 *
 * 顺序即表单展示顺序；`default` 一律是字符串，布尔存 '1'/'0'，数字存十进制。
 */
export const SETTING_DEFS: readonly SettingDef[] = [
  // —— 站点 ——
  { key: 'site.name', group: 'site', label: '站点名称', type: 'text', default: '论坛' },
  {
    key: 'site.image',
    group: 'site',
    label: '站点介绍图片',
    type: 'text',
    default: '',
    hint: '直接上传图片，或填站内路径 / https:// 外链；显示在站点描述上方',
  },
  { key: 'site.description', group: 'site', label: '站点描述', type: 'text', default: '' },
  { key: 'site.keywords', group: 'site', label: '关键词', type: 'text', default: '', hint: '英文逗号分隔' },
  { key: 'site.icp', group: 'site', label: 'ICP 备案号', type: 'text', default: '' },
  { key: 'site.footer', group: 'site', label: '页脚附加文本', type: 'text', default: '' },
  {
    key: 'site.lang',
    group: 'site',
    label: '站点语言',
    type: 'select',
    default: 'zh-cn',
    options: [
      { value: 'zh-cn', label: '简体中文' },
      { value: 'zh-tw', label: '繁體中文' },
      { value: 'en-us', label: 'English' },
    ],
  },
  { key: 'site.adminBindIp', group: 'site', label: '后台仅限当前 IP', type: 'boolean', default: '0' },
  { key: 'site.pagesize', group: 'site', label: '列表每页条数', type: 'number', default: '50', hint: '旧站默认 50' },
  {
    key: 'site.postlistPagesize',
    group: 'site',
    label: '帖子每页楼层数',
    type: 'number',
    default: '100',
    hint: '旧站默认 100',
  },

  // —— 阅读权限（tt_read）——
  { key: 'read.guestRead', group: 'read', label: '游客可读', type: 'boolean', default: '1' },
  { key: 'read.guestReply', group: 'read', label: '游客可回复', type: 'boolean', default: '0' },
  { key: 'read.minCredits', group: 'read', label: '阅读所需最低积分', type: 'number', default: '0' },
  { key: 'read.postRead', group: 'read', label: '允许阅读帖子内容', type: 'boolean', default: '1' },

  // —— 高亮（huux_hlight）——
  { key: 'highlight.enable', group: 'highlight', label: '启用高亮', type: 'boolean', default: '1' },
  { key: 'highlight.guest', group: 'highlight', label: '游客可见高亮', type: 'boolean', default: '1' },
  { key: 'highlight.style', group: 'highlight', label: '高亮样式', type: 'text', default: '' },

  // —— 帖子信息（haya_post_info）——
  { key: 'post.info.enable', group: 'post-info', label: '显示帖子信息', type: 'boolean', default: '1' },
  { key: 'post.info.showMobile', group: 'post-info', label: '显示手机端标识', type: 'boolean', default: '1' },
  { key: 'post.info.showRegTime', group: 'post-info', label: '显示注册时间', type: 'boolean', default: '0' },
  { key: 'post.info.showPostSort', group: 'post-info', label: '显示发帖顺序', type: 'boolean', default: '0' },
  { key: 'post.info.showSeeHim', group: 'post-info', label: '显示「查看他」', type: 'boolean', default: '0' },
  { key: 'post.info.showSeeFirstFloor', group: 'post-info', label: '显示「只看该作者」', type: 'boolean', default: '0' },
  { key: 'post.info.showListViews', group: 'post-info', label: '列表显示浏览量', type: 'boolean', default: '0' },
  { key: 'post.info.showIndexListForum', group: 'post-info', label: '首页列表显示版块', type: 'boolean', default: '0' },
  {
    key: 'post.info.showIndexListForumUsernameBefore',
    group: 'post-info',
    label: '版块名置于作者前',
    type: 'boolean',
    default: '0',
  },
  { key: 'post.info.atUserToNotice', group: 'post-info', label: '@ 用户发送通知', type: 'boolean', default: '0' },
  {
    key: 'post.info.postDefaultSort',
    group: 'post-info',
    label: '帖子默认排序',
    type: 'select',
    default: 'asc',
    options: [
      { value: 'asc', label: '正序（旧→新）' },
      { value: 'desc', label: '倒序（新→旧）' },
    ],
  },
  { key: 'post.info.postShowFirstFloor', group: 'post-info', label: '帖子页显示楼主楼', type: 'boolean', default: '1' },
  { key: 'post.info.forumShowPagination', group: 'post-info', label: '版块页显示分页', type: 'boolean', default: '1' },
  { key: 'post.info.showSettingForum', group: 'post-info', label: '显示版块设置入口', type: 'boolean', default: '0' },
  {
    key: 'post.info.indexShowFids',
    group: 'post-info',
    label: '首页只显示指定版块',
    type: 'text',
    default: '',
    hint: '逗号分隔的 fid，留空=全部',
  },
  { key: 'post.info.todayThreadHightlighter', group: 'post-info', label: '今日新帖高亮', type: 'boolean', default: '0' },

  // —— 短代码（abs_shortcode / till_shortcode_*）——
  {
    key: 'shortcode.rules',
    group: 'shortcode',
    label: '短代码规则',
    type: 'json',
    default: '[]',
    hint: 'JSON 数组，每项含 name / mode / html',
  },

  // —— 搜索（xn_search；search.conf 为旧版敏感配置，保留兼容）——
  {
    key: 'search.type',
    group: 'search',
    label: '搜索方式',
    type: 'select',
    default: 'like',
    options: [
      { value: 'like', label: 'LIKE 模糊匹配' },
      { value: 'fulltext', label: '全文索引' },
      { value: 'siteUrl', label: '跳转站外搜索' },
    ],
  },
  {
    key: 'search.range',
    group: 'search',
    label: '搜索范围',
    type: 'select',
    default: '1',
    options: [
      { value: '0', label: '主题 + 帖子' },
      { value: '1', label: '仅主题标题' },
      { value: '2', label: '仅帖子正文' },
    ],
  },
  {
    key: 'search.siteUrl',
    group: 'search',
    label: '站外搜索地址',
    type: 'text',
    default: 'https://www.baidu.com/s?wd=site%3A{host}%20{keyword}',
    hint: '支持 {host} 与 {keyword} 占位符',
  },
  { key: 'search.conf', group: 'search', label: '搜索配置（旧版兼容）', type: 'json', sensitive: true, default: '' },

  // —— 友链（仅保留字号；新增/编辑友链在「链接管理」页，见 src/admin/friendlinks.ts）——
  { key: 'friendlink.fontSize', group: 'friendlink', label: '友链字号', type: 'number', default: '12' },
  { key: 'friendlink.conf', group: 'friendlink', label: '友链配置（旧版兼容）', type: 'json', default: '' },

  // —— 神回复（tianapi）——
  { key: 'godreply.apiKey', group: 'godreply', label: 'API Key', type: 'secret', sensitive: true, default: '' },

  // —— 附件 ——
  { key: 'attach.maxSize', group: 'attach', label: '单个附件上限（MB）', type: 'number', default: '10' },
  {
    key: 'attach.allowedExt',
    group: 'attach',
    label: '允许的扩展名',
    type: 'json',
    default: DEFAULT_ATTACH_EXT,
    hint: 'JSON 数组，小写不带点',
  },

  // —— 发帖 ——
  { key: 'post.minLength', group: 'post', label: '正文最少字数', type: 'number', default: '1' },
  { key: 'post.maxLength', group: 'post', label: '正文最多字数', type: 'number', default: '20000' },
  { key: 'post.interval', group: 'post', label: '发帖间隔（秒）', type: 'number', default: '30' },
  // —— 轮播与横幅 ——
  {
    key: 'carousel.interval',
    group: 'carousel',
    label: '轮换时长（秒）',
    type: 'number',
    default: '5',
    hint: '首页轮播图自动切换间隔，默认 5 秒（1–600）',
  },
] as const;

/** key → 定义 */
export const SETTING_DEF_MAP: ReadonlyMap<string, SettingDef> = new Map(SETTING_DEFS.map((def) => [def.key, def]));

/** 敏感项 key 清单（PR-005 审计用） */
export const SENSITIVE_SETTING_KEYS: readonly string[] = SETTING_DEFS.filter((def) => def.sensitive === true).map(
  (def) => def.key,
);

/** 合法 key 判定 */
export function isKnownSetting(key: string): boolean {
  return SETTING_DEF_MAP.has(key);
}

/** 掩码：`••••` + 末 4 位；过短的值只给全掩码，绝不透露长度以外的信息 */
export function maskSecret(value: string): string {
  const masked = '••••';
  if (value === '') return '';
  const tail = value.length > 4 ? value.slice(-4) : '';
  return tail === '' ? masked : `${masked}${tail}`;
}

/** 布尔入库形式 */
function normalizeBoolean(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (['1', 'true', 'on', 'yes'].includes(value)) return '1';
  return '0';
}

export type SettingValidation = { ok: true; value: string } | { ok: false; error: string };

/**
 * 按类型校验输入值。
 *
 * 返回的 `value` 是入库形式；空字符串一律允许（表示清空槽位，敏感项由保存逻辑另行保护）。
 */
export function validateSettingValue(def: SettingDef, raw: string): SettingValidation {
  const value = raw ?? '';
  switch (def.type) {
    case 'text':
    case 'textarea':
    case 'secret': {
      if (value.length > 20000) return { ok: false, error: `${def.label} 过长（上限 20000 字符）` };
      if (/[\0\r]/.test(value)) return { ok: false, error: `${def.label} 含不可控字符` };
      return { ok: true, value };
    }
    case 'number': {
      if (value.trim() === '') return { ok: true, value: '' };
      if (!/^-?\d+$/.test(value.trim())) return { ok: false, error: `${def.label} 必须是整数` };
      const num = Number(value.trim());
      if (!Number.isSafeInteger(num)) return { ok: false, error: `${def.label} 超出范围` };
      if (num < 0) return { ok: false, error: `${def.label} 不能为负数` };
      return { ok: true, value: String(num) };
    }
    case 'boolean': {
      return { ok: true, value: normalizeBoolean(value) };
    }
    case 'select': {
      const options = def.options ?? [];
      const allowed = options.map((option) => option.value);
      if (value === '') return { ok: true, value: '' };
      // 允许按展示文案提交（兼容手填/脚本），统一存成 value
      const byLabel = options.find((option) => option.label === value);
      if (byLabel !== undefined) return { ok: true, value: byLabel.value };
      if (!allowed.includes(value)) return { ok: false, error: `${def.label} 取值不在允许范围` };
      return { ok: true, value };
    }
    case 'json': {
      if (value.trim() === '') return { ok: true, value: '' };
      try {
        const parsed = JSON.parse(value) as unknown;
        if (parsed === null) return { ok: false, error: `${def.label} 不能是 null` };
        return { ok: true, value: JSON.stringify(parsed) };
      } catch {
        return { ok: false, error: `${def.label} 不是合法 JSON` };
      }
    }
    default: {
      return { ok: false, error: `${def.label} 类型未知` };
    }
  }
}

/** 读接口里的单条设置 */
export interface SettingView {
  readonly key: string;
  /** 入库原始值；敏感项恒为空串（永不回传明文） */
  readonly value: string;
  /** 敏感项当前是否有值 */
  readonly set: boolean;
  /** 敏感项掩码；非敏感项为空串 */
  readonly masked: string;
}

/** 读取全部设置（含未落库项，用 default 兜底），敏感项只给 set/masked */
export function loadSettings(db: AppDatabase): SettingView[] {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const stored = new Map(rows.map((row) => [row.key, row.value]));

  return SETTING_DEFS.map((def) => {
    const raw = stored.get(def.key);
    const current = raw === undefined ? def.default : raw;
    if (def.sensitive === true) {
      const set = current !== '';
      return { key: def.key, value: '', set, masked: set ? maskSecret(current) : '' };
    }
    return { key: def.key, value: current, set: current !== '', masked: '' };
  });
}

/** 读取单项的**内部**值（服务端用，如邮件配置；不用于回传前端） */
export function readSetting(db: AppDatabase, key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (row?.value === undefined) return SETTING_DEF_MAP.get(key)?.default ?? fallback;
  return row.value;
}

/** 是否存在明文存储的敏感项 */
export function hasSetting(db: AppDatabase, key: string): boolean {
  return readSetting(db, key) !== '';
}

/** 写入单项（内部；路由请用 saveSettings） */
export function writeSetting(db: AppDatabase, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, nowSeconds());
}

export interface SaveSettingsResult {
  readonly saved: string[];
  readonly unchanged: string[];
  readonly errors: string[];
}

/**
 * 批量保存设置。
 *
 * 规则：
 * - 未注册的 key 直接忽略（不报错，防伪造字段落库）；
 * - 类型校验失败 → 收集错误，整批不写入（避免半保存）；
 * - 敏感项：空串或等于当前掩码 → 保持不变；否则覆盖。
 *
 * 返回的错误信息不含任何设置值（防日志/页面泄漏）。
 */
export function saveSettings(db: AppDatabase, input: Readonly<Record<string, string>>): SaveSettingsResult {
  const errors: string[] = [];
  const pending: Array<{ key: string; value: string }> = [];
  const unchanged: string[] = [];

  for (const def of SETTING_DEFS) {
    if (!Object.prototype.hasOwnProperty.call(input, def.key)) continue;
    const raw = input[def.key] ?? '';

    if (def.sensitive === true) {
      const trimmed = raw.trim();
      if (trimmed === '') {
        unchanged.push(def.key);
        continue;
      }
      const current = readSetting(db, def.key);
      // 掩码判定：去掉提示后缀（"（留空表示不修改）" 等）后仍以 •••• 开头 → 视为不修改。
      // 缓存/密码管理器把 placeholder 文本当值回填是常见情况，不能因此覆盖真实密钥。
      const stripped = trimmed.replace(/[（(][^）)]*[）)]\s*$/, '').trim();
      const looksMasked = stripped.startsWith('••••') || trimmed.startsWith('••••');
      if (looksMasked || (current !== '' && (trimmed === current || trimmed === maskSecret(current)))) {
        unchanged.push(def.key);
        continue;
      }
      pending.push({ key: def.key, value: trimmed });
      continue;
    }

    const result = validateSettingValue(def, raw);
    if (!result.ok) {
      errors.push(result.error);
      continue;
    }
    pending.push({ key: def.key, value: result.value });
  }

  if (errors.length > 0) return { saved: [], unchanged, errors };

  const run = db.transaction(() => {
    for (const item of pending) writeSetting(db, item.key, item.value);
  });
  run();

  return { saved: pending.map((item) => item.key), unchanged, errors };
}

/**
 * 写入初始默认值（幂等）：只在键不存在时插入，绝不覆盖已有值。
 *
 * 后台首次进入 / 建库后调用，保证 PR-006「槽位必须存在」。
 */
export function seedDefaultSettings(db: AppDatabase): number {
  const stmt = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING');
  const at = nowSeconds();
  let inserted = 0;
  const run = db.transaction(() => {
    for (const def of SETTING_DEFS) {
      const info = stmt.run(def.key, def.default, at);
      inserted += info.changes;
    }
  });
  run();
  return inserted;
}

/** 敏感值指纹（审计/日志用，不可逆；不含明文） */
export function fingerprintSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

/** 按分组返回设置项定义（表单渲染用） */
export function settingsByGroup(): Array<{ group: SettingGroup; defs: SettingDef[] }> {
  return SETTING_GROUPS.map((group) => ({
    group,
    defs: SETTING_DEFS.filter((def) => def.group === group.id),
  }));
}
