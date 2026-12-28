/**
 * 神回复（tianapi_godreply）。
 *
 * 旧站实现是插件 hook `index_site_brief_after.htm`：每次首页渲染都请求
 * `http://api.tianapi.com/txapi/godreply/?key=<APIKEY>`，把 JSON 里的
 * `newslist[0].title/content` 直接拼到侧栏卡片里。
 *
 * 行为对齐旧站：每次首页请求都现拉一次（刷新即更新，不做进程内缓存），
 * 只补两件事：
 * 1. 4 秒超时（避免 API 抖动拖死首页）；
 * 2. 返回内容按纯文本渲染（由 JSX 自动转义），不信任第三方 HTML。
 */

import type { AppDatabase } from './db.js';
import { readSetting } from './settings.js';

/** 神回复卡片内容 */
export interface GodReply {
  readonly title: string;
  readonly content: string;
}

/** 请求失败时的固定文案（与旧站一致） */
export const GODREPLY_FAILED_TEXT = '数据读取失败，请检查该插件的apikey';

/** tianapi 神回复接口（旧站硬编码的地址） */
export const GODREPLY_API_URL = 'http://api.tianapi.com/txapi/godreply/?key=';

/**
 * tianapi 不可用时的免费兜底（v1.0.17）：一言接口，免 Key。
 *
 * 线上实测旧站同一把 tianapi key 返回 `code=150 可调用次数不足`，旧站本身也显示失败文案；
 * 为让神回复卡片继续可用，tianapi 失败（配额不足 / 网络异常 / 返回空）时改拉一言。
 */
export const GODREPLY_FALLBACK_API_URL = 'https://v1.hitokoto.cn/';

const TIMEOUT_MS = 4000;

/** 兼容旧测试导出；现在不做缓存，无操作。 */
export function clearGodReplyCache(): void {}

interface GodReplyResponse {
  readonly code?: number;
  readonly newslist?: ReadonlyArray<{ readonly title?: string; readonly content?: string }>;
}

interface HitokotoResponse {
  readonly hitokoto?: string;
  readonly from?: string;
}

/** 拉 tianapi 神回复；失败返回 null */
async function fetchTianapiGodReply(
  fetchImpl: typeof fetch,
  key: string,
  signal: AbortSignal,
): Promise<GodReply | null> {
  try {
    const response = await fetchImpl(`${GODREPLY_API_URL}${encodeURIComponent(key)}`, {
      signal,
      headers: { 'user-agent': 'xiuno2/1.0' },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as GodReplyResponse;
    const item = data.newslist?.[0];
    const content = typeof item?.content === 'string' ? item.content.trim() : '';
    if (data.code !== 200 || content === '') return null;
    return {
      title: typeof item?.title === 'string' ? item.title.trim() : '',
      content,
    };
  } catch {
    return null;
  }
}

/** 兜底：拉一言（免 Key）；失败返回 null */
async function fetchHitokotoReply(fetchImpl: typeof fetch, signal: AbortSignal): Promise<GodReply | null> {
  try {
    const response = await fetchImpl(GODREPLY_FALLBACK_API_URL, {
      signal,
      headers: { 'user-agent': 'xiuno2/1.0', accept: 'application/json' },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as HitokotoResponse;
    const content = typeof data.hitokoto === 'string' ? data.hitokoto.trim() : '';
    if (content === '') return null;
    return { title: typeof data.from === 'string' ? data.from.trim() : '', content };
  } catch {
    return null;
  }
}

/**
 * 读取神回复；key 为空返回 null（前台不渲染卡片）。
 *
 * 先走 tianapi（旧站同款）；失败时兜底一言，两者都失败才显示固定失败文案。
 *
 * @param fetchImpl 可注入的 fetch（测试用），默认用全局 fetch
 */
export async function loadGodReply(
  db: AppDatabase,
  options: { readonly fetchImpl?: typeof fetch } = {},
): Promise<GodReply | null> {
  const key = readSetting(db, 'godreply.apiKey').trim();
  if (key === '') return null;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const failed: GodReply = { title: '', content: GODREPLY_FAILED_TEXT };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const primary = await fetchTianapiGodReply(fetchImpl, key, controller.signal);
    if (primary !== null) return primary;
    const fallback = await fetchHitokotoReply(fetchImpl, controller.signal);
    return fallback ?? failed;
  } finally {
    clearTimeout(timer);
  }
}
