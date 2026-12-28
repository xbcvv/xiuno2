/**
 * 后台概览页 —— 按 xiuno 原版后台「站点统计信息 / 服务器信息」卡片布局。
 */

import type { FC } from 'hono/jsx';
import type { RecentLoginRow } from '../../session.js';
import { formatDateTime } from '../utils.js';
import { AdminLayout } from './layout.js';

export interface CountRow {
  readonly label: string;
  readonly count: number;
}

export interface DashboardProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  counts: readonly CountRow[];
  health: { ok: boolean; schemaVersion: number | null; uptime: number };
  recentLogins: readonly RecentLoginRow[];
  /** 未落库的默认设置项数量（提示用户去设置中心保存） */
  pendingSettings: number;
  /** 主题运营统计（v1.0.20）：精华 / 置顶 / 标题高亮 各多少条 */
  modStats?:
    | { readonly digests: number; readonly topThreads: number; readonly hlights: number }
    | undefined;
}

const ipText = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '—';
  const parts = [Math.floor(value / 16777216) % 256, Math.floor(value / 65536) % 256, Math.floor(value / 256) % 256, value % 256];
  return parts.join('.');
};

/** 两列一组的统计表（label 左、value 右），与旧站概览一致 */
const CountTable: FC<{ counts: readonly CountRow[] }> = (props) => {
  const rows: CountRow[][] = [];
  for (let i = 0; i < props.counts.length; i += 2) rows.push(props.counts.slice(i, i + 2));
  return (
    <table class="table table-sm mb-0">
      <tbody>
        {rows.map((pair) => (
          <tr>
            {pair.map((row) => (
              <>
                <td class="text-muted" width="22%">
                  {row.label}
                </td>
                <td width="28%">{row.count}</td>
              </>
            ))}
            {pair.length === 1 ? (
              <>
                <td class="text-muted" width="22%"></td>
                <td width="28%"></td>
              </>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export const DashboardPage: FC<DashboardProps> = (props) => (
  <AdminLayout
    title="概览"
    active="dashboard"
    csrfToken={props.csrfToken}
    username={props.username}
    {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
  >
    {props.pendingSettings === 0 ? (
      <div class="alert alert-success py-2">全部槽位已落库。</div>
    ) : (
      <div class="alert alert-warning py-2">
        还有 {props.pendingSettings} 个设置槽位仍使用默认值，可到 <a href="/admin/settings">设置中心</a> 保存后落库。
      </div>
    )}

    <div class="card">
      <div class="card-header">站点统计信息</div>
      <div class="card-body">
        <CountTable counts={props.counts} />
        {props.modStats === undefined ? null : (
          <div class="border-top mt-2 pt-2 small">
            <span class="text-muted">主题运营：</span>
            精华 <b>{props.modStats.digests}</b> 条 · 置顶 <b>{props.modStats.topThreads}</b> 条 · 标题高亮{' '}
            <b>{props.modStats.hlights}</b> 条
            <a class="ml-2" href="/admin/threads/mods">
              去管理
            </a>
          </div>
        )}
      </div>
    </div>

    <div class="row">
      <div class="col-md-6">
        <div class="card">
          <div class="card-header">运行状态</div>
          <div class="card-body">
            <table class="table table-sm mb-0">
              <tbody>
                <tr>
                  <td class="text-muted" width="40%">
                    健康检查
                  </td>
                  <td>
                    <span class={props.health.ok ? 'badge badge-success' : 'badge badge-danger'}>
                      {props.health.ok ? '正常' : '异常'}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td class="text-muted">schema 版本</td>
                  <td>{props.health.schemaVersion === null ? '未知' : props.health.schemaVersion}</td>
                </tr>
                <tr>
                  <td class="text-muted">已运行</td>
                  <td>{Math.max(0, props.health.uptime)} 秒</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="col-md-6">
        <div class="card">
          <div class="card-header">最近登录</div>
          <div class="card-body">
            {props.recentLogins.length === 0 ? (
              <p class="text-muted mb-0">暂无登录记录。</p>
            ) : (
              <table class="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>时间</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {props.recentLogins.map((row) => (
                    <tr>
                      <td>{row.username}</td>
                      <td>{formatDateTime(row.login_date)}</td>
                      <td>{ipText(row.login_ip)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  </AdminLayout>
);
