/**
 * 后台运行期引导：建会话表、清理过期会话。
 *
 * 单独成模块，避免 `app.ts` 直接依赖会话实现细节。
 */

import type { AppDatabase } from '../db.js';
import { ensureAdminSchema, nowSeconds } from './schema.js';

export { ensureAdminSchema };

/**
 * 历史遗留：v1.0.17 曾在此自动创建默认管理员 `admin`（弱口令）。
 *
 * **v1.0.31 起已完全移除**：空库首次启动请访问 `/admin/setup` 自设强口令（≥8 位），
 * 代码库中不再保留任何默认账号或默认口令（仓库公开后弱口令等于人人可登）。
 * 保留本段注释只为解释旧版本升级者为何找不到默认账号。
 */

/** 清理过期会话（错误不外抛：清理失败不应影响启动） */
export function purgeExpiredSessionsSafe(db: AppDatabase): number {
  try {
    return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowSeconds()).changes;
  } catch {
    return 0;
  }
}
