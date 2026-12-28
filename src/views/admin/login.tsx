/**
 * 站点登录页（前台 /login 与后台 /admin/login 共用）。
 *
 * 同一套会话：登录后普通用户跳回 `next`（默认首页），管理员可再进后台。
 */

import type { FC } from 'hono/jsx';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminAuthLayout } from './layout.js';

export interface LoginPageProps {
  csrfToken: string;
  error?: string | undefined;
  username?: string | undefined;
  /** 登录成功后的站内回跳地址（已由路由层校验；缺省不渲染隐藏字段） */
  next?: string | undefined;
  /** 标题（前台「登录」/ 后台「登录后台」） */
  title?: string | undefined;
  /** 表单提交地址（前台 /login / 后台 /admin/login） */
  action?: string | undefined;
}

/** 登录失败统一文案（不区分用户不存在 / 密码错误 / 已锁定） */
export const LOGIN_FAILED_TEXT = '用户名或密码不正确';

export const LoginPage: FC<LoginPageProps> = (props) => (
  <AdminAuthLayout title={props.title ?? '登录'} error={props.error}>
    <form method="post" action={props.action ?? "/admin/login"} autocomplete="off">
      <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
      {props.next === undefined ? null : <input type="hidden" name="next" value={props.next} />}
      <div class="form-group">
        <label for="login-username">用户名或邮箱</label>
        <input id="login-username" class="form-control" type="text" name="username" value={props.username ?? ''} maxlength={120} required autocomplete="username" />
      </div>
      <div class="form-group">
        <label for="login-password">密码</label>
        <input id="login-password" class="form-control" type="password" name="password" maxlength={200} required autocomplete="current-password" />
      </div>
      <button class="btn btn-primary btn-block" type="submit">登录</button>
    </form>
    <p class="text-muted small text-center mt-3 mb-0">管理员登录后可在右上角进入「后台」。</p>
  </AdminAuthLayout>
);
