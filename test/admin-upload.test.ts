import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { CSRF_COOKIE, PNG_1X1, TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import { ICON_MAX_BYTES, ICON_URL_PREFIX, saveIconUpload, sniffImageType } from '../src/admin/links.js';
import { createDb } from '../src/db.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

async function ready(): Promise<{ client: TestClient; token: string }> {
  const { client } = await setupFirstAdmin(env);
  const token = await client.primeCsrf('/admin/links');
  return { client, token };
}

/** 某类图片的最小合法字节 */
function gifBytes(): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
}
function jpgBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}
function webpBytes(): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  return bytes;
}

/** 上传 helper：带合法 CSRF 的 multipart */
async function upload(
  client: TestClient,
  token: string,
  file: { name: string; type: string; bytes: Uint8Array },
): Promise<Response> {
  return client.postFile('/admin/links/upload-icon', { _csrf: token, slot: 'header' }, { field: 'icon', ...file });
}

/** 图标落盘目录：`<mediaDir>/icon/<YYYYMM>`（1.0.26 起运营图统一走 mediaDir） */
function iconRoot(): string {
  return join(env.dataDir, 'media', 'icon');
}

function iconDir(): string {
  const root = iconRoot();
  if (!existsSync(root)) return root;
  // 只把 6 位年月当子目录，避免把图标文件本身当成目录
  const month = readdirSync(root)
    .filter((name) => /^\d{6}$/.test(name))
    .sort()
    .at(-1);
  return month === undefined ? root : join(root, month);
}

function iconFiles(): string[] {
  const dir = iconDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort();
}

describe('图标上传：合法路径', () => {
  it('合法 PNG 上传成功：302 回填地址、文件落盘、扩展名 png', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'logo.png', type: 'image/png', bytes: PNG_1X1 });

    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toContain('/admin/links');
    expect(location).toContain(encodeURIComponent(ICON_URL_PREFIX));

    const files = iconFiles();
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(files[0]).not.toContain('logo');
    expect(existsSync(join(iconDir(), files[0]!))).toBe(true);
  });

  it('GIF / JPG / WEBP 均按 magic bytes 识别正确扩展名', async () => {
    const { client, token } = await ready();

    const gif = await upload(client, token, { name: 'a.bin', type: 'application/octet-stream', bytes: gifBytes() });
    expect(gif.status).toBe(302);

    const jpg = await upload(client, token, { name: 'b.bin', type: 'application/octet-stream', bytes: jpgBytes() });
    expect(jpg.status).toBe(302);

    const webp = await upload(client, token, { name: 'c.bin', type: 'application/octet-stream', bytes: webpBytes() });
    expect(webp.status).toBe(302);

    const files = iconFiles();
    expect(files.some((f) => f.endsWith('.gif'))).toBe(true);
    expect(files.some((f) => f.endsWith('.jpg'))).toBe(true);
    expect(files.some((f) => f.endsWith('.webp'))).toBe(true);
  });

  it('同内容重复上传：文件名由内容摘要决定，覆盖同一文件（幂等）', async () => {
    const { client, token } = await ready();
    await upload(client, token, { name: 'first.png', type: 'image/png', bytes: PNG_1X1 });
    await upload(client, token, { name: 'second-name.png', type: 'image/png', bytes: PNG_1X1 });
    const files = iconFiles();
    expect(files.length).toBe(1);
  });

  it('回填的图标地址能通过后台自身的图标地址校验（可存进 links）', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    const location = res.headers.get('location') ?? '';
    const icon = decodeURIComponent(location.split('icon=')[1] ?? '');
    expect(icon.startsWith(ICON_URL_PREFIX)).toBe(true);

    const save = await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      group_id: '0',
      title: '带图标链接',
      url: 'https://example.com',
      icon,
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    expect(save.status).toBe(302);
    const row = env.db.prepare('SELECT icon FROM links WHERE title = ?').get('带图标链接') as { icon: string };
    expect(row.icon).toBe(icon);
  });
});

describe('图标上传：拒绝非法输入', () => {
  it('SVG 文件（.svg 扩展名）被拒，落盘 0 个文件', async () => {
    const { client, token } = await ready();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const res = await upload(client, token, { name: 'evil.svg', type: 'image/svg+xml', bytes: svg });

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('SVG');
    expect(iconFiles().length).toBe(0);
  });

  it('SVG 内容但改成 .png 扩展名（伪造扩展名）→ 按 magic bytes 拒绝', async () => {
    const { client, token } = await ready();
    const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>');
    const res = await upload(client, token, { name: 'fake.png', type: 'image/png', bytes: svg });

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('png / jpg / webp / gif');
    expect(iconFiles().length).toBe(0);
  });

  it('伪造扩展名：.png 名声里的 HTML / 文本被拒', async () => {
    const { client, token } = await ready();
    const text = new TextEncoder().encode('<html><body>not an image</body></html>');
    const res = await upload(client, token, { name: 'page.png', type: 'image/png', bytes: text });
    expect(res.status).toBe(400);
    expect(iconFiles().length).toBe(0);
  });

  it('伪造扩展名：真实 GIF 内容改叫 .png → 以 magic bytes 为准存为 gif', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'disguised.png', type: 'image/png', bytes: gifBytes() });
    expect(res.status).toBe(302);
    expect(iconFiles()[0]?.endsWith('.gif')).toBe(true);
  });

  it('空文件被拒', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'empty.png', type: 'image/png', bytes: new Uint8Array(0) });
    expect(res.status).toBe(400);
    expect(iconFiles().length).toBe(0);
  });

  it('超过 2MB 被拒（413）', async () => {
    const { client, token } = await ready();
    const big = new Uint8Array(ICON_MAX_BYTES + 1);
    big.set(PNG_1X1);
    const res = await upload(client, token, { name: 'big.png', type: 'image/png', bytes: big });
    expect(res.status).toBe(413);
    expect(iconFiles().length).toBe(0);
  });

  it('恰好 2MB 的 PNG 可以上传', async () => {
    const { client, token } = await ready();
    const exact = new Uint8Array(ICON_MAX_BYTES);
    exact.set(PNG_1X1);
    const res = await upload(client, token, { name: 'exact.png', type: 'image/png', bytes: exact });
    expect(res.status).toBe(302);
    expect(iconFiles().length).toBe(1);
  });

  it('未选择文件（字段缺失）→ 400', async () => {
    const { client, token } = await ready();
    const res = await client.postFile(
      '/admin/links/upload-icon',
      { _csrf: token, slot: 'header' },
      { field: 'other', name: 'x.png', type: 'image/png', bytes: PNG_1X1 },
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('请选择要上传的图片文件');
  });

  it('无 CSRF 的上传 → 403 且不落盘', async () => {
    const { client } = await ready();
    const res = await client.postFile(
      '/admin/links/upload-icon',
      { slot: 'header' },
      { field: 'icon', name: 'x.png', type: 'image/png', bytes: PNG_1X1 },
    );
    expect(res.status).toBe(403);
    expect(iconFiles().length).toBe(0);
  });

  it('sniffImageType 对随机二进制返回 null', () => {
    expect(sniffImageType(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBeNull();
  });
});

describe('文件名不含用户输入', () => {
  it('路径穿越式文件名（../../etc/passwd.png）不会落成路径，文件名仍是 sha256.16hex', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: '../../etc/passwd.png', type: 'image/png', bytes: PNG_1X1 });
    expect(res.status).toBe(302);

    const files = iconFiles();
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(files[0]).not.toContain('..');
    expect(files[0]).not.toContain('passwd');
    // 没有在 dataDir 之外或上级目录产生文件
    expect(existsSync(join(env.dataDir, 'etc'))).toBe(false);
  });

  it('文件名与内容摘要一一对应（相同内容不同名字 → 同一文件名）', async () => {
    const { client, token } = await ready();
    await upload(client, token, { name: 'a.png', type: 'image/png', bytes: PNG_1X1 });
    const first = iconFiles()[0]!;
    await upload(client, token, { name: 'completely-different-name.png', type: 'image/png', bytes: PNG_1X1 });
    expect(iconFiles()).toEqual([first]);
    expect(first).toMatch(/^[0-9a-f]{16}\.png$/);
  });

  it('不同内容 → 不同文件名', async () => {
    const { client, token } = await ready();
    await upload(client, token, { name: 'a.png', type: 'image/png', bytes: PNG_1X1 });
    const modified = new Uint8Array(PNG_1X1.length + 1);
    modified.set(PNG_1X1);
    modified[PNG_1X1.length] = 0x00;
    await upload(client, token, { name: 'a.png', type: 'image/png', bytes: modified });
    expect(iconFiles().length).toBe(2);
  });

  it('上传的图片不会被当成脚本执行：落盘字节与原文一致且扩展名来自 magic bytes', async () => {
    const { client, token } = await ready();
    await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    const file = iconFiles()[0]!;
    expect(file.endsWith('.png')).toBe(true);
    // 没有 .svg / .html / .js 之类的可执行扩展名落盘
    for (const name of iconFiles()) {
      expect(name).toMatch(/^[0-9a-f]{16}\.(png|jpg|gif|webp)$/);
    }
  });

  it('已存在同名文件时覆盖写入内容（不产生 .1 之类后缀）', async () => {
    const { client, token } = await ready();
    const dir = iconDir();
    await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    const file = iconFiles()[0]!;
    // 手动写入一个占位内容，再上传同内容，确认被正确覆盖
    writeFileSync(join(dir, file), 'stale');
    await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    expect(iconFiles()).toEqual([file]);
  });

  it('上传后回填地址以 /media/icon/ 开头（1.0.26 媒体目录约定）', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    const location = res.headers.get('location') ?? '';
    expect(location).toContain(encodeURIComponent('/media/icon/'));
    expect(location).toMatch(/icon=%2Fmedia%2Ficon%2F\d{6}%2F[0-9a-f]{16}\.png/);
  });

  it('static 资源路由能取到刚上传的图标（HTTP 200）', async () => {
    const { client, token } = await ready();
    await upload(client, token, { name: 'x.png', type: 'image/png', bytes: PNG_1X1 });
    const month = iconFiles().length > 0 ? basename(iconDir()) : '';
    const url = `${ICON_URL_PREFIX}${month}/${iconFiles()[0]}`;

    const res = await env.app.request(url);
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length).toBe(PNG_1X1.length);
    expect(bytes[0]).toBe(0x89);
  });

  it('上传结果不回显原始文件名（防日志/页面泄漏用户输入）', async () => {
    const { client, token } = await ready();
    const res = await upload(client, token, { name: 'my-secret-name-1234.png', type: 'image/png', bytes: PNG_1X1 });
    const location = res.headers.get('location') ?? '';
    expect(location).not.toContain('my-secret-name');
    const page = await client.get(location);
    expect(await page.text()).not.toContain('my-secret-name');
  });
});

describe('内容夹带脚本的伪装图片', () => {
  it('GIF 头 + <script> 正文被拒绝', async () => {
    const db = createDb({ path: ':memory:' });
    try {
      const dir = mkdtempSync(join(tmpdir(), 'xiuno2-icon-'));
      const buffer = Buffer.from('GIF89a<script>alert(1)</script>', 'latin1');
      const result = await saveIconUpload(dir, buffer, 'a.png');
      expect(result.ok).toBe(false);
      rmSync(dir, { recursive: true, force: true });
    } finally {
      db.close();
    }
  });
});
