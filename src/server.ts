/**
 * 进程入口：打开数据库 → 校验/迁移 schema → 注册路由 → 监听端口。
 *
 * 优雅关闭：SIGTERM / SIGINT 时停止接受新连接并关闭数据库。
 */

import { serve } from '@hono/node-server';
import { config } from './config.js';
import { assertSchemaVersion, closeDb, createDb, migrateSchema, setDb } from './db.js';
import { createApp } from './app.js';
import { hasAdmin } from './admin/accounts.js';

export interface StartServerOptions {
  /** 覆盖监听端口 */
  port?: number;
  /** 覆盖数据目录 */
  dataDir?: string;
  /** 覆盖数据库路径 */
  dbPath?: string;
}

export interface RunningServer {
  close: () => Promise<void>;
  port: number;
}

/**
 * 启动 HTTP 服务（测试可直接调用并关闭）。
 */
export function startServer(options: StartServerOptions = {}): RunningServer {
  const dataDir = options.dataDir ?? config.dataDir;
  const dbPath = options.dbPath ?? (options.dataDir === undefined ? config.dbPath : `${options.dataDir}/xiuno2.db`);
  const port = options.port ?? config.port;

  const db = createDb({ path: dbPath });
  // 启动时幂等建表；版本不符由 assertSchemaVersion 给出明确错误
  migrateSchema(db);
  assertSchemaVersion(db);
  setDb(db);

  const app = createApp({ db, dataDir, startedAt: Date.now() });

  // v1.0.31：不再自动创建默认管理员（旧版本曾用弱口令种子，已彻底移除）。
  // 空库首次启动时由 /admin/setup 让用户自设强口令（≥8 位），避免仓库与全网公开已知口令。
  if (!hasAdmin(db)) {
    console.log('[xiuno2] 尚无管理员：请打开 /admin/setup 设置初始账号与强口令（至少 8 位）');
  }

  const server = serve({ fetch: app.fetch, port }, (info) => {
    console.log(`[xiuno2] 已启动：http://127.0.0.1:${info.port}（数据目录 ${dataDir}）`);
  });

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= new Promise<void>((resolve) => {
      server.close(() => {
        closeDb();
        resolve();
      });
    });
    return closing;
  };

  return { close, port };
}

const isMain = process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`;

if (isMain) {
  const running = startServer();

  const shutdown = (signal: string): void => {
    console.log(`[xiuno2] 收到 ${signal}，正在关闭…`);
    running
      .close()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        console.error('[xiuno2] 关闭失败:', err instanceof Error ? err.message : String(err));
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}
