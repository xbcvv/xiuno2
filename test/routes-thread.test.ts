import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, type AppDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';

function makeDb(): { db: AppDatabase; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'xiuno2-thread-'));
  const db = createDb({ path: join(dir, 'xiuno2.db') });
  return {
    db,
    cleanup: () => {
      if (db.open) db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function seedThread(db: AppDatabase): void {
  db.prepare('INSERT INTO forums (fid, name, brief, create_date) VALUES (?, ?, ?, ?)').run(1, '综合', '', 1700000000);
  db.prepare(
    `INSERT INTO users (uid, gid, email, username, password_hash, legacy_salt, password_algo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(1, 1, 'a@example.com', '楼主甲', 'deadbeef', 'salt', 'legacy-md5');
  db.prepare(
    `INSERT INTO users (uid, gid, email, username, password_hash, legacy_salt, password_algo)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(2, 1, 'b@example.com', '回复乙', 'cafebabe', 'salt', 'legacy-md5');

  db.prepare(
    `INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, views, posts, firstpid, lastpid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(10, 1, 1, '测试主题标题', 1700000000, 1700003600, 42, 2, 100, 102);

  // 楼主帖：正文带 upload/ 相对路径图片（旧站写法，无前导斜杠）
  db.prepare(
    `INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    100,
    10,
    1,
    1,
    1700000000,
    0,
    '<p>楼主正文内容</p><p><img src="upload/attach/202202/1_demo.png" alt="示例" /></p>',
  );
  db.prepare(
    `INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(101, 10, 2, 0, 1700001000, 0, '<p>第一条回复</p>');
  db.prepare(
    `INSERT INTO posts (pid, tid, uid, isfirst, create_date, doctype, message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(102, 10, 2, 0, 1700003600, 0, '<p>第二条回复</p>');
}

describe('GET /t/:tid 帖子详情', () => {
  it('返回 200，楼主帖 + 2 条回复都渲染出来', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);
    seedThread(db);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/t/10');

    expect(res.status).toBe(200);
    const body = await res.text();

    expect(body).toContain('测试主题标题');
    expect(body).toContain('楼主正文内容');
    expect(body).toContain('第一条回复');
    expect(body).toContain('第二条回复');
    expect(body).toContain('楼主甲');
    expect(body).toContain('回复乙');
  });

  it('正文里的 upload/ 相对路径被归一到 /upload/', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);
    seedThread(db);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const body = await (await app.request('/t/10')).text();

    expect(body).toContain('src="/upload/attach/202202/1_demo.png"');
    // 不应残留无前导斜杠的旧写法
    expect(body).not.toMatch(/src="upload\//);
  });

  it('正文里的脚本被消毒，不原样输出', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);
    seedThread(db);
    db.prepare('UPDATE posts SET message = ? WHERE pid = ?').run(
      '<p>正常文本</p><script>alert(1)</script><img src=x onerror=alert(1)>',
      101,
    );

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const body = await (await app.request('/t/10')).text();

    expect(body).toContain('正常文本');
    expect(body).not.toMatch(/<script>alert/);
    expect(body).not.toMatch(/onerror=/);
  });

  it('主题不存在返回 404 统一错误页', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/t/9999', { headers: { accept: 'text/html' } });

    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toContain('页面不存在');
  });

  it('非数字 tid 返回 404', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/t/abc', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(404);
  });
});

describe('GET /f/:fid 版块列表', () => {
  it('置顶优先，其次按 last_date 降序', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);
    seedThread(db);

    db.prepare(
      `INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, views, posts, firstpid, lastpid, top)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(11, 1, 1, '较旧主题', 1700000000, 1700001000, 1, 0, 200, 200, 0);
    db.prepare(
      `INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, views, posts, firstpid, lastpid, top)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(12, 1, 1, '置顶主题', 1600000000, 1600000000, 1, 0, 201, 201, 1);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/f/1');
    expect(res.status).toBe(200);
    const body = await res.text();

    const posTop = body.indexOf('置顶主题');
    const posNew = body.indexOf('测试主题标题');
    const posOld = body.indexOf('较旧主题');
    expect(posTop).toBeGreaterThan(-1);
    expect(posNew).toBeGreaterThan(-1);
    expect(posOld).toBeGreaterThan(-1);
    // 置顶 → last_date 最新 → 较旧
    expect(posTop).toBeLessThan(posNew);
    expect(posNew).toBeLessThan(posOld);
  });

  it('版块不存在返回 404', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/f/999', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(404);
  });
});

describe('GET /healthz', () => {
  it('返回 ok + schemaVersion + uptime', async () => {
    const { db, cleanup } = makeDb();
    cleanups.push(cleanup);

    const app = createApp({ db, dataDir: '/tmp/xiuno2-not-used' });
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; schemaVersion: number; uptime: number };
    expect(json.ok).toBe(true);
    expect(json.schemaVersion).toBe(1);
    expect(typeof json.uptime).toBe('number');
  });
});
