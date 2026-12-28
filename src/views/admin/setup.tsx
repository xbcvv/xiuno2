/**
 * 后台初始化页（创建首个管理员）。
 */

import type { FC } from 'hono/jsx';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminAuthLayout } from './layout.js';

export interface SetupPageProps {
  csrfToken: string;
  error?: string | undefined;
  /** 回填值（密码永不回填） */
  username?: string | undefined;
  email?: string | undefined;
}

export const SetupPage: FC<SetupPageProps> = (props) => (
  <AdminAuthLayout title="初始化管理员" error={props.error}>
    <p class="text-muted small">
      这是首次初始化，创建的管理员账号将拥有后台全部权限。初始化完成后该入口自动关闭。
    </p>
    <form method="post" action="/admin/setup" autocomplete="off">
      <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
      <div class="form-group">
        <label for="setup-username">用户名</label>
        <input id="setup-username" class="form-control" type="text" name="username" value={props.username ?? ''} maxlength={20} required autocomplete="off" />
        <small class="form-text text-muted">3-20 个字符，中英文、数字、下划线、连字符</small>
      </div>
      <div class="form-group">
        <label for="setup-email">邮箱</label>
        <input id="setup-email" class="form-control" type="email" name="email" value={props.email ?? ''} maxlength={120} required autocomplete="off" />
      </div>
      <div class="form-group">
        <label for="setup-password">密码</label>
        <input id="setup-password" class="form-control" type="password" name="password" minlength={8} maxlength={200} required autocomplete="off" />
        <small class="form-text text-muted">至少 8 个字符</small>
      </div>
      <div class="form-group">
        <label for="setup-password2">确认密码</label>
        <input id="setup-password2" class="form-control" type="password" name="password2" minlength={8} maxlength={200} required autocomplete="off" />
      </div>
      <button class="btn btn-primary btn-block" type="submit">创建管理员</button>
    </form>
  </AdminAuthLayout>
);

/** 已有管理员时的提示页（GET/POST 均 409） */
export interface SetupClosedPageProps {
  csrfToken: string;
}

export const SetupClosedPage: FC<SetupClosedPageProps> = () => (
  <AdminAuthLayout title="初始化已关闭">
    <p class="text-muted small">
      站点已有管理员账号，初始化入口永久关闭。如需进入后台请直接登录。
    </p>
    <p>
      <a href="/admin/login">前往登录</a>
    </p>
  </AdminAuthLayout>
);
