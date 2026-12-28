/**
 * 账号管理页 —— xiuno 后台「用户列表 + 弹窗表单」布局（v1.0.17 起新建/编辑均走弹窗）。
 *
 * 敏感项铁律：口令字段不回显，输入框 `type=password`、`value=""`、`autocomplete=off`；
 * 列表只展示算法名，不展示哈希。
 */

import type { FC } from 'hono/jsx';
import type { AccountRow } from '../../admin/accounts.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { avatarUrlOf } from '../../avatar.js';
import { AdminLayout } from './layout.js';

export interface AccountFormValues {
  readonly username: string;
  readonly email: string;
  readonly mobile: string;
  readonly isAdmin: boolean;
}

export interface AccountsPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  accounts: readonly AccountRow[];
  /** 当前登录账号 uid（禁止自删） */
  selfUid: number;
  /** 正在编辑的账号；缺省表示新建 */
  editing?: AccountRow | undefined;
  /** 表单回填值（校验失败时保留用户输入；编辑时只回填非口令字段） */
  form?: AccountFormValues | undefined;
  /** 弹窗初始是否打开（校验失败 / ?edit= / ?new=1） */
  modalOpen?: boolean | undefined;
  notice?: string | undefined;
  error?: string | undefined;
}

/** 弹窗脚本：新建/编辑/关闭 */
const ACCOUNT_MODAL_SCRIPT = `
(function () {
  var modal = document.getElementById('account-modal');
  if (!modal) return;
  var backdrop = document.getElementById('account-modal-backdrop');
  var form = document.getElementById('account-form');
  var titleEl = document.getElementById('account-modal-title');
  var submitEl = document.getElementById('account-submit');
  var pwdLabel = document.getElementById('account-password-label');
  var pwdInput = document.getElementById('account-password');
  var pwd2Input = document.getElementById('account-password2');
  var pwdHint = document.getElementById('account-password-hint');
  var avatarBox = document.getElementById('account-avatar');
  var avatarImg = document.getElementById('account-avatar-img');
  var avatarForm = document.getElementById('account-avatar-form');
  var avatarDelete = document.getElementById('account-avatar-delete-form');
  var usernameInput = document.getElementById('account-username');
  var emailInput = document.getElementById('account-email');
  var mobileInput = document.getElementById('account-mobile');
  var roleUser = document.getElementById('role-user');
  var roleAdmin = document.getElementById('role-admin');

  function setOpen(open) {
    modal.style.display = open ? 'block' : 'none';
    modal.classList.toggle('show', open);
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (backdrop) {
      backdrop.style.display = open ? 'block' : 'none';
      backdrop.classList.toggle('show', open);
    }
    /* v1.0.18：补 Bootstrap 4 的 body 锁滚类，弹窗超高时才能在弹窗体内滚动 */
    document.body.classList.toggle('modal-open', open);
  }
  function openNew() {
    if (form) form.setAttribute('action', '/admin/accounts');
    if (titleEl) titleEl.textContent = '新建账号';
    if (submitEl) submitEl.textContent = '确定';
    if (pwdLabel) pwdLabel.textContent = '密码';
    if (pwdInput) { pwdInput.value = ''; pwdInput.required = true; }
    if (pwd2Input) pwd2Input.value = '';
    if (pwdHint) pwdHint.textContent = '至少 8 个字符。';
    if (usernameInput) usernameInput.value = '';
    if (emailInput) emailInput.value = '';
    if (mobileInput) mobileInput.value = '';
    if (roleUser) roleUser.checked = true;
    if (roleAdmin) roleAdmin.checked = false;
    if (avatarBox) avatarBox.style.display = 'none';
    setOpen(true);
  }
  function openEdit(btn) {
    var uid = btn.getAttribute('data-uid') || '';
    if (form) form.setAttribute('action', '/admin/accounts/' + uid);
    if (titleEl) titleEl.textContent = '编辑账号 #' + uid;
    if (submitEl) submitEl.textContent = '保存修改';
    if (pwdLabel) pwdLabel.textContent = '新密码（留空不修改）';
    if (pwdInput) { pwdInput.value = ''; pwdInput.required = false; }
    if (pwd2Input) pwd2Input.value = '';
    if (pwdHint) pwdHint.textContent = '留空表示不修改密码；至少 8 个字符。';
    if (usernameInput) usernameInput.value = btn.getAttribute('data-username') || '';
    if (emailInput) emailInput.value = btn.getAttribute('data-email') || '';
    if (mobileInput) mobileInput.value = btn.getAttribute('data-mobile') || '';
    var isAdmin = btn.getAttribute('data-admin') === '1';
    if (roleUser) roleUser.checked = !isAdmin;
    if (roleAdmin) roleAdmin.checked = isAdmin;
    if (avatarBox) avatarBox.style.display = '';
    if (avatarImg) avatarImg.setAttribute('src', btn.getAttribute('data-avatar-url') || '');
    if (avatarForm) avatarForm.setAttribute('action', '/admin/accounts/' + uid + '/avatar');
    if (avatarDelete) {
      avatarDelete.setAttribute('action', '/admin/accounts/' + uid + '/avatar/delete');
      avatarDelete.style.display = btn.getAttribute('data-avatar-has') === '1' ? '' : 'none';
    }
    setOpen(true);
  }
  document.querySelectorAll('[data-account-new]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) { ev.preventDefault(); openNew(); });
  });
  document.querySelectorAll('[data-account-edit]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) { ev.preventDefault(); openEdit(btn); });
  });
  document.querySelectorAll('[data-account-close]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) { ev.preventDefault(); setOpen(false); });
  });
  modal.addEventListener('click', function (ev) { if (ev.target === modal) setOpen(false); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modal.style.display === 'block') setOpen(false);
  });
  if (modal.style.display === 'block') setOpen(true);
})();
`;

/** 时间戳 → `YYYY-MM-DD HH:mm`（0 显示「—」） */
function fmtTime(seconds: number): string {
  if (!Number.isInteger(seconds) || seconds <= 0) return '—';
  const date = new Date(seconds * 1000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const AccountsPage: FC<AccountsPageProps> = (props) => {
  const editing = props.editing;
  const values: AccountFormValues = props.form ?? {
    username: editing?.username ?? '',
    email: editing?.email ?? '',
    mobile: editing?.mobile ?? '',
    isAdmin: editing === undefined ? false : editing.gid === 1,
  };
  const action = editing === undefined ? '/admin/accounts' : `/admin/accounts/${editing.uid}`;
  const heading = editing === undefined ? '新建账号' : `编辑账号 #${editing.uid}`;
  const modalOpen = props.modalOpen === true;

  return (
    <AdminLayout
      title="账号管理"
      active="accounts"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
      {...(props.notice === undefined ? {} : { notice: props.notice })}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      <div class="btn-group admin-tabs" role="group">
        <a class="btn btn-sm btn-primary active" href="/admin/accounts">
          用户列表
        </a>
        <button class="btn btn-sm btn-outline-secondary" type="button" data-account-new="1">
          新建账号
        </button>
      </div>

      <div class="card">
        <div class="card-header">现有账号（{props.accounts.length}）</div>
        <div class="card-body p-0">
          <table class="table table-striped table-sm mb-0">
            <thead>
              <tr>
                <th style="width:44px">UID</th>
                <th style="width:56px">头像</th>
                <th>用户名</th>
                <th>邮箱</th>
                <th>角色</th>
                <th>密码算法</th>
                <th>最近登录</th>
                <th>次数</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {props.accounts.map((row) => (
                <tr>
                  <td>{row.uid}</td>
                  <td>
                    {row.avatar !== '' ? (
                      <img
                        src={avatarUrlOf(row.uid, row.avatar)}
                        alt=""
                        style="width:32px;height:32px;border-radius:50%;object-fit:cover"
                      />
                    ) : (
                      <span class="text-muted small">—</span>
                    )}
                  </td>
                  <td>
                    {row.username}
                    {row.uid === props.selfUid ? <span class="badge badge-info ml-1">当前</span> : null}
                  </td>
                  <td>{row.email}</td>
                  <td>
                    {row.gid === 1 ? (
                      <span class="badge badge-success">管理员</span>
                    ) : (
                      <span class="badge badge-secondary">普通用户</span>
                    )}
                  </td>
                  <td>
                    <code>{row.passwordAlgo}</code>
                  </td>
                  <td>{fmtTime(row.loginDate)}</td>
                  <td>{row.logins}</td>
                  <td class="text-nowrap">
                    <button
                      class="btn btn-sm btn-outline-primary"
                      type="button"
                      data-account-edit="1"
                      data-uid={row.uid}
                      data-username={row.username}
                      data-email={row.email}
                      data-mobile={row.mobile}
                      data-admin={row.gid === 1 ? '1' : '0'}
                      data-avatar-url={avatarUrlOf(row.uid, row.avatar)}
                      data-avatar-has={row.avatar !== '' ? '1' : '0'}
                    >
                      编辑
                    </button>
                    {row.uid === props.selfUid ? null : (
                      <form method="post" action={`/admin/accounts/${row.uid}/delete`} class="d-inline">
                        <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                        <button type="submit" class="btn btn-sm btn-outline-danger ml-1">
                          删除
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div
        class={`modal fade${modalOpen ? ' show' : ''}`}
        id="account-modal"
        tabindex={-1}
        role="dialog"
        aria-labelledby="account-modal-title"
        aria-hidden={modalOpen ? 'false' : 'true'}
        style={modalOpen ? 'display:block' : 'display:none'}
      >
        <div class="modal-dialog modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="account-modal-title">
                {heading}
              </h5>
              <button type="button" class="close" data-account-close="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              <form method="post" action={action} autocomplete="off" id="account-form">
                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="account-username">
                    用户名
                  </label>
                  <div class="col-md-7">
                    <input
                      type="text"
                      class="form-control"
                      id="account-username"
                      name="username"
                      value={values.username}
                      maxlength={20}
                      autocomplete="off"
                      required
                    />
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="account-email">
                    邮箱
                  </label>
                  <div class="col-md-7">
                    <input
                      type="email"
                      class="form-control"
                      id="account-email"
                      name="email"
                      value={values.email}
                      maxlength={120}
                      autocomplete="off"
                      required
                    />
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="account-mobile">
                    手机号
                  </label>
                  <div class="col-md-7">
                    <input
                      type="text"
                      class="form-control"
                      id="account-mobile"
                      name="mobile"
                      value={values.mobile}
                      maxlength={32}
                      autocomplete="off"
                    />
                    <small class="form-text text-muted">可选。</small>
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right">角色</label>
                  <div class="col-md-7">
                    <div class="form-check form-check-inline">
                      <input class="form-check-input" type="radio" id="role-user" name="role" value="user" checked={!values.isAdmin} />
                      <label class="form-check-label" for="role-user">
                        普通用户
                      </label>
                    </div>
                    <div class="form-check form-check-inline">
                      <input class="form-check-input" type="radio" id="role-admin" name="role" value="admin" checked={values.isAdmin} />
                      <label class="form-check-label" for="role-admin">
                        管理员
                      </label>
                    </div>
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" id="account-password-label" for="account-password">
                    {editing === undefined ? '密码' : '新密码（留空不修改）'}
                  </label>
                  <div class="col-md-7">
                    <input
                      type="password"
                      class="form-control"
                      id="account-password"
                      name="password"
                      value=""
                      maxlength={200}
                      autocomplete="new-password"
                      spellcheck={false}
                      required={editing === undefined}
                    />
                    <small class="form-text text-muted" id="account-password-hint">
                      {editing === undefined ? '至少 8 个字符。' : '留空表示不修改密码；至少 8 个字符。'}
                    </small>
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="account-password2">
                    确认密码
                  </label>
                  <div class="col-md-7">
                    <input
                      type="password"
                      class="form-control"
                      id="account-password2"
                      name="password2"
                      value=""
                      maxlength={200}
                      autocomplete="new-password"
                      spellcheck={false}
                    />
                  </div>
                </div>

                <div id="account-avatar" style={editing === undefined ? 'display:none' : ''}>
                  <hr />
                  <div class="form-group row mb-0">
                    <label class="col-md-3 col-form-label text-right">账号头像</label>
                    <div class="col-md-7">
                      <div class="d-flex align-items-center flex-wrap">
                        <img
                          id="account-avatar-img"
                          src={editing === undefined ? '' : avatarUrlOf(editing.uid, editing.avatar)}
                          alt="头像"
                          style="width:64px;height:64px;border-radius:50%;object-fit:cover;background:#eee"
                        />
                        <form
                          method="post"
                          action={editing === undefined ? '/admin/accounts' : `/admin/accounts/${editing.uid}/avatar`}
                          enctype="multipart/form-data"
                          class="ml-3"
                          id="account-avatar-form"
                        >
                          <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                          <input type="file" name="avatar" accept="image/png,image/jpeg,image/gif,image/webp" required />
                          <button class="btn btn-sm btn-primary ml-2" type="submit">
                            上传头像
                          </button>
                          <small class="form-text text-muted">
                            PNG / JPG / GIF / WebP，≤2MB；头像与账号绑定，保存后立即生效。
                          </small>
                        </form>
                        <form
                          method="post"
                          action={editing === undefined ? '/admin/accounts' : `/admin/accounts/${editing.uid}/avatar/delete`}
                          class="ml-2"
                          id="account-avatar-delete-form"
                          style={editing === undefined || editing.avatar === '' ? 'display:none' : ''}
                        >
                          <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                          <button class="btn btn-sm btn-outline-danger" type="submit">
                            清除头像
                          </button>
                        </form>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="form-group row mb-0 mt-3">
                  <div class="col-md-7 offset-md-3">
                    <button type="submit" class="btn btn-primary" id="account-submit">
                      {editing === undefined ? '确定' : '保存修改'}
                    </button>
                    <button type="button" class="btn btn-outline-secondary ml-2" data-account-close="1">
                      取消
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
      <div
        class={`modal-backdrop fade${modalOpen ? ' show' : ''}`}
        id="account-modal-backdrop"
        style={modalOpen ? 'display:block' : 'display:none'}
      />
      <script dangerouslySetInnerHTML={{ __html: ACCOUNT_MODAL_SCRIPT }} />
    </AdminLayout>
  );
};
