/**
 * 用户中心头像 / 改密 + 神回复卡片。
 */

import { afterEach, describe, expect, it } from 'vitest';
import { avatarBucket, avatarUrlOf, DEFAULT_AVATAR_URL, detectImageExt } from '../src/avatar.js';
import { clearGodReplyCache, GODREPLY_FAILED_TEXT, loadGodReply } from '../src/godreply.js';
import { createDb } from '../src/db.js';
import { writeSetting } from '../src/settings.js';
import { makeEnv, setupFirstAdmin, TestClient } from './admin-helpers.js';

/** 1×1 PNG（真实文件头，用于检测） */
const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

describe('头像 URL 推导', () => {
  it('空值回退默认头像', () => {
    expect(avatarUrlOf(1, '')).toBe(DEFAULT_AVATAR_URL);
    expect(avatarUrlOf(1, '   ')).toBe(DEFAULT_AVATAR_URL);
  });

  it('旧站时间戳语义 → /upload/avatar/000/1.png?<stamp>', () => {
    expect(avatarBucket(1)).toBe('000');
    // 旧站按 9 位 uid 取前三位的语义，但实际文件名用原 uid；桶只影响目录
    expect(avatarBucket(1234)).toBe('000');
    expect(avatarBucket(12345678)).toBe('012');
    expect(avatarUrlOf(1, '1798000000')).toBe('/upload/avatar/000/1.png?1798000000');
  });

  it('时间戳带扩展名（jpg）→ 保留扩展名', () => {
    expect(avatarUrlOf(7, '1798000000.jpg')).toBe('/upload/avatar/000/7.jpg?1798000000');
  });

  it('完整 URL 与站内绝对路径原样返回', () => {
    expect(avatarUrlOf(1, 'https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    expect(avatarUrlOf(1, '/img/nav/x.png')).toBe('/img/nav/x.png');
  });

  it('无法识别的值回退默认头像（不把用户输入直接塞进 src）', () => {
    expect(avatarUrlOf(1, 'javascript:alert(1)')).toBe(DEFAULT_AVATAR_URL);
    expect(avatarUrlOf(1, '"><script>')).toBe(DEFAULT_AVATAR_URL);
    expect(avatarUrlOf(1, '123.zzz')).toBe(DEFAULT_AVATAR_URL);
  });
});

describe('图片类型识别', () => {
  it('识别 PNG / JPEG', () => {
    expect(detectImageExt(PNG_BYTES)).toBe('png');
    expect(detectImageExt(JPEG_BYTES)).toBe('jpg');
  });

  it('非图片返回 null', () => {
    expect(detectImageExt(Uint8Array.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))).toBeNull();
    expect(detectImageExt(Uint8Array.from([0x89]))).toBeNull();
  });
});

describe('用户中心：头像上传与改密', () => {

  it('未登录访问 /my 跳转登录页', async () => {
    const env = makeEnv();
    const client = new TestClient(env);
    const res = await client.get('/my');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/login');
  });

  it('/my 默认显示个人资料，四个 tab 入口都在', async () => {
    const env = makeEnv();
    const { client } = await setupFirstAdmin(env);
    const res = await client.get('/my');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('个人资料');
    expect(html).toContain('/my?tab=avatar');
    expect(html).toContain('/my?tab=password');
    expect(html).toContain('/my?tab=threads');
  });

  it('上传 PNG 头像成功：落盘 + 头像 URL 指向 /upload/avatar/000/<uid>.png', async () => {
    const env = makeEnv();
    const { client, uid } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/my');
    const res = await client.postFile('/my/avatar', { _csrf: token }, { field: 'file', name: 'a.png', type: 'image/png', bytes: PNG_BYTES });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('saved=avatar');

    const row = env.db.prepare('SELECT avatar FROM users WHERE uid = ?').get(uid) as { avatar: string };
    expect(row.avatar).toMatch(/^\d+$/);

    const page = await client.get('/my?tab=avatar');
    const html = await page.text();
    expect(html).toContain(`/upload/avatar/000/${uid}.png`);
  });

  it('上传非图片被拒（400，不写库）', async () => {
    const env = makeEnv();
    const { client, uid } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/my');
    const res = await client.postFile('/my/avatar', { _csrf: token }, {
      field: 'file',
      name: 'x.html',
      type: 'text/html',
      bytes: Uint8Array.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('只支持');
    const row = env.db.prepare('SELECT avatar FROM users WHERE uid = ?').get(uid) as { avatar: string };
    expect(row.avatar).toBe('');
  });

  it('改密：旧密码错误 400，正确则换新哈希并可登录', async () => {
    const env = makeEnv();
    const { client } = await setupFirstAdmin(env);
    const username = 'rootadmin';
    let token = await client.primeCsrf('/my');

    const bad = await client.post('/my/password', {
      _csrf: token,
      old_password: 'wrong-pass-123',
      new_password: 'brand-new-pass-1',
      new_password2: 'brand-new-pass-1',
    });
    expect(bad.status).toBe(400);

    token = await client.primeCsrf('/my');
    const ok = await client.post('/my/password', {
      _csrf: token,
      old_password: 'root-pass-123',
      new_password: 'brand-new-pass-1',
      new_password2: 'brand-new-pass-1',
    });
    expect(ok.status).toBe(302);

    const fresh = new TestClient(env);
    const loginToken = await fresh.primeCsrf('/login');
    const login = await fresh.post('/login', { _csrf: loginToken, username, password: 'brand-new-pass-1' });
    expect(login.status).toBe(302);
  });

  it('改密：新密码过短被拒', async () => {
    const env = makeEnv();
    const { client } = await setupFirstAdmin(env);
    const token = await client.primeCsrf('/my');
    const res = await client.post('/my/password', {
      _csrf: token,
      old_password: 'root-pass-123',
      new_password: 'short',
      new_password2: 'short',
    });
    expect(res.status).toBe(400);
  });
});

describe('神回复', () => {
  afterEach(() => clearGodReplyCache());

  const makeFetch = (payload: unknown, ok = true): typeof fetch =>
    (async () => new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch;

  it('API Key 为空 → 不渲染（返回 null）', async () => {
    const db = createDb({ path: ':memory:' });
    expect(await loadGodReply(db)).toBeNull();
  });

  it('成功：解析 newslist[0]，每次调用都重新请求（刷新即更新）', async () => {
    const db = createDb({ path: ':memory:' });
    writeSetting(db, 'godreply.apiKey', 'KEY-1');
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ code: 200, newslist: [{ title: '神回复', content: '人生苦短' }] }), { status: 200 });
    }) as unknown as typeof fetch;

    const first = await loadGodReply(db, { fetchImpl });
    expect(first).toEqual({ title: '神回复', content: '人生苦短' });
    const second = await loadGodReply(db, { fetchImpl });
    expect(second).toEqual(first);
    expect(calls).toBe(2);
  });

  it('tianapi 与兜底都失败 → 固定文案（与旧站一致），同样不缓存', async () => {
    const db = createDb({ path: ':memory:' });
    writeSetting(db, 'godreply.apiKey', 'KEY-2');
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const reply = await loadGodReply(db, { fetchImpl });
    expect(reply?.content).toBe(GODREPLY_FAILED_TEXT);
    await loadGodReply(db, { fetchImpl });
    await loadGodReply(db, { fetchImpl });
    // v1.0.17 起 tianapi 失败会再试一次一言兜底，每次加载最多 2 次请求
    expect(calls).toBe(6);
  });

  it('tianapi 配额不足（code=150）→ 走一言兜底，仍能显示内容', async () => {
    const db = createDb({ path: ':memory:' });
    writeSetting(db, 'godreply.apiKey', 'KEY-QUOTA');
    const fetchImpl = (async (input: unknown) => {
      const url = String(input);
      if (url.includes('tianapi')) {
        return new Response(JSON.stringify({ code: 150, msg: 'API可调用次数不足' }), { status: 200 });
      }
      return new Response(JSON.stringify({ hitokoto: '月落乌啼霜满天', from: '枫桥夜泊' }), { status: 200 });
    }) as unknown as typeof fetch;

    const reply = await loadGodReply(db, { fetchImpl });
    expect(reply).toEqual({ title: '枫桥夜泊', content: '月落乌啼霜满天' });
  });

  it('tianapi 正常时不走兜底', async () => {
    const db = createDb({ path: ':memory:' });
    writeSetting(db, 'godreply.apiKey', 'KEY-OK');
    let fallbackCalls = 0;
    const fetchImpl = (async (input: unknown) => {
      const url = String(input);
      if (url.includes('tianapi')) {
        return new Response(JSON.stringify({ code: 200, newslist: [{ title: '神回复', content: '人生苦短' }] }), { status: 200 });
      }
      fallbackCalls += 1;
      return new Response(JSON.stringify({ hitokoto: '不该用到' }), { status: 200 });
    }) as unknown as typeof fetch;

    const reply = await loadGodReply(db, { fetchImpl });
    expect(reply).toEqual({ title: '神回复', content: '人生苦短' });
    expect(fallbackCalls).toBe(0);
  });

  it('code != 200 视为失败', async () => {
    const db = createDb({ path: ':memory:' });
    writeSetting(db, 'godreply.apiKey', 'KEY-3');
    const reply = await loadGodReply(db, { fetchImpl: makeFetch({ code: 150, msg: 'limit' }) });
    expect(reply?.content).toBe(GODREPLY_FAILED_TEXT);
  });

  it('首页填了 Key 后出现「神回复」卡片', async () => {
    const env = makeEnv();
    writeSetting(env.db, 'godreply.apiKey', 'KEY-DISPLAY');
    const client = new TestClient(env);
    // 避免真实外网：把 fetch 换成失败实现也能渲染固定文案
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    try {
      const res = await client.get('/');
      const html = await res.text();
      expect(html).toContain('神回复');
      expect(html).toContain(GODREPLY_FAILED_TEXT);
    } finally {
      globalThis.fetch = original;
      clearGodReplyCache();
    }
  });

  it('首页未填 Key → 不出现神回复卡片', async () => {
    const env = makeEnv();
    const client = new TestClient(env);
    const html = await (await client.get('/')).text();
    expect(html).not.toContain('神回复');
  });
});
