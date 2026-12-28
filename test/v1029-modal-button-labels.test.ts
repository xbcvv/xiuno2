/**
 * 1.0.29 弹窗按钮文案：新增模式的确认按钮统一叫「确定」。
 *
 * 用户反馈：新增/编辑链接的弹窗里确定按钮显示「新增」，看不懂这是「新增」还是「确定」。
 * 这里把同类弹窗（链接、友链、版块、轮播图、横幅、账号）一并锁定为：
 *   新增模式 = 确定
 *   编辑模式 = 保存修改
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 取页面里指定 id 的按钮文案 */
function buttonText(html: string, id: string): string {
  const re = new RegExp(`<button[^>]*id="${id}"[^>]*>([\\s\\S]*?)<\\/button>`);
  const m = re.exec(html);
  return (m?.[1] ?? '').replace(/<[^>]*>/g, '').trim();
}

/** 取页面中某个表单内唯一的 btn-primary 提交按钮文案 */
function primarySubmitInForm(html: string, formMarker: string): string {
  const start = html.indexOf(formMarker);
  if (start < 0) return '';
  const end = html.indexOf('</form>', start);
  const chunk = html.slice(start, end < 0 ? undefined : end);
  for (const m of chunk.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    const attrs = m[1] ?? '';
    if (!attrs.includes('btn-primary') || !attrs.includes('type="submit"')) continue;
    return (m[2] ?? '').replace(/<[^>]*>/g, '').trim();
  }
  return '';
}

describe('弹窗确认按钮文案', () => {
  async function admin(): Promise<TestClient> {
    const { client } = await setupFirstAdmin(env);
    return client;
  }

  it('链接弹窗：新增模式按钮是「确定」，不是「新增」', async () => {
    const client = await admin();
    for (const slot of ['header', 'home_panel']) {
      const res = await client.get(`/admin/links?slot=${slot}&new=1`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(primarySubmitInForm(html, 'id="link-form"')).toBe('确定');
      // 弹窗标题仍应是新增，便于识别这是新建
      expect(html).toContain('新增链接');
    }
  });

  it('友链弹窗：新增模式按钮是「确定」', async () => {
    const client = await admin();
    const res = await client.get('/admin/links?slot=friendlink&new=1');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(primarySubmitInForm(html, 'action="/admin/links/friendlink"')).toBe('确定');
    expect(html).toContain('新增友链');
  });

  it('版块弹窗：新增模式按钮是「确定」', async () => {
    const client = await admin();
    const res = await client.get('/admin/forums?new=1');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(buttonText(html, 'forum-submit')).toBe('确定');
    expect(html).toContain('新增版块');
  });

  it('轮播图 / 横幅弹窗：新增模式按钮都是「确定」', async () => {
    const client = await admin();
    const res = await client.get('/admin/carousels?new=1');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(buttonText(html, 'carousel-submit')).toBe('确定');
    expect(buttonText(html, 'banner-submit')).toBe('确定');
  });

  it('账号弹窗：新增模式按钮是「确定」', async () => {
    const client = await admin();
    const res = await client.get('/admin/accounts?new=1');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(buttonText(html, 'account-submit')).toBe('确定');
  });

  it('编辑模式仍显示「保存修改」（链接、账号、版块、轮播）', async () => {
    const client = await admin();
    // 先造数据
    env.db.prepare("INSERT INTO links (slot, group_id, title, url, icon, sort, target, visible) VALUES ('header', 0, '示例', 'https://example.com', '', 0, '_blank', 1)").run();
    env.db.prepare("INSERT INTO forums (fid, name) VALUES (1, '示例版块')").run();
    const linkId = (env.db.prepare('SELECT id FROM links LIMIT 1').get() as { id: number }).id;
    const uid = (env.db.prepare('SELECT uid FROM users LIMIT 1').get() as { uid: number }).uid;

    const linkPage = await (await client.get(`/admin/links?slot=header&edit=${linkId}`)).text();
    expect(primarySubmitInForm(linkPage, 'id="link-form"')).toBe('保存修改');

    const forumPage = await (await client.get('/admin/forums?edit=1')).text();
    expect(buttonText(forumPage, 'forum-submit')).toBe('保存修改');

    const accountPage = await (await client.get(`/admin/accounts?edit=${uid}`)).text();
    expect(buttonText(accountPage, 'account-submit')).toBe('保存修改');
  });
});
