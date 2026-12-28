/**
 * 链接管理页（xiuno 后台 Bootstrap 布局）。
 *
 * - 顶部导航（header）：列表 + 弹窗表单（新增/编辑均弹窗）；不展示图标上传与分区管理（用不到）。
 * - 首页图标墙（home_panel）：列表 + 弹窗表单（新增/编辑均弹窗，弹窗内可上传图标或填 https 外链）
 *   + 分区管理。
 * - 1.0.26：弹窗内的「图标地址」是一个输入框 + 上传按钮，上传结果原地回填（AJAX），
 *   不再依赖整页 302 + URL 参数（那样会丢掉正在填的其他字段）。
 */

import type { FC } from 'hono/jsx';
import type { AdminLinkRow } from '../../admin/links.js';
import type { FriendLinkAdminRow } from '../../admin/friendlinks.js';
import type { LinkGroupRow } from '../../repo.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminLayout } from './layout.js';
import { FriendLinksCard, type FriendLinkFormValues } from './friendlinks.js';

/** 三个子页：顶部导航 / 首页图标墙 / 友情链接 */
export type LinksSlot = 'header' | 'home_panel' | 'friendlink';

export interface LinkFormValues {
  readonly title: string;
  readonly url: string;
  readonly icon: string;
  readonly sort: string;
  readonly groupId: string;
  readonly target: string;
  readonly visible: boolean;
}

export interface LinksPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  slot: LinksSlot;
  links: readonly AdminLinkRow[];
  groups: readonly LinkGroupRow[];
  groupCounts: ReadonlyMap<number, number>;
  editing?: AdminLinkRow | undefined;
  /** 新增弹窗初始打开（?new=1 或新增校验失败回显） */
  creating?: boolean | undefined;
  /** 校验失败时回填表单（优先于 editing 值） */
  formValues?: LinkFormValues | undefined;
  notice?: string | undefined;
  error?: string | undefined;
  uploadedIcon?: string | undefined;
  /** 友链 tab 数据 */
  friendLinks?: readonly FriendLinkAdminRow[] | undefined;
  friendLinkEditing?: FriendLinkAdminRow | undefined;
  friendLinkFormValues?: FriendLinkFormValues | undefined;
  friendLinkError?: string | undefined;
}

const SLOT_LABELS: Readonly<Record<'header' | 'home_panel', string>> = {
  header: '顶部导航',
  home_panel: '首页图标墙',
};

const EMPTY_VALUES: LinkFormValues = {
  title: '',
  url: '',
  icon: '',
  sort: '0',
  groupId: '0',
  target: '_blank',
  visible: true,
};

const LINK_MODAL_SCRIPT = `
(function () {
  var modal = document.getElementById('link-modal');
  if (!modal) return;
  var backdrop = document.getElementById('link-modal-backdrop');
  var titleEl = document.getElementById('link-modal-title');
  var idInput = document.getElementById('link-id');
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
  function setValue(id, value) {
    var el = document.getElementById(id);
    if (el) el.value = value;
  }
  function resetForm(iconDefault) {
    setValue('link-title', '');
    setValue('link-url', '');
    setValue('link-icon', iconDefault || '');
    setValue('link-sort', '0');
    setValue('link-group', '0');
    setValue('link-target', '_blank');
    var visible = document.getElementById('link-visible');
    if (visible) visible.checked = true;
    if (idInput) idInput.value = '';
    var statusEl = document.getElementById('link-icon-status');
    if (statusEl) statusEl.textContent = '可上传 png / jpg / webp / gif（≤2MB，不支持 SVG），也可直接填 https 外链，留空显示默认图标。';
    var submitEl = document.getElementById('link-submit');
    if (submitEl) submitEl.textContent = '确定';
  }
  function fillForm(el) {
    var d = el.dataset;
    if (idInput) idInput.value = d.id || '';
    setValue('link-title', d.title || '');
    setValue('link-url', d.url || '');
    setValue('link-icon', d.icon || '');
    setValue('link-sort', d.sort || '0');
    setValue('link-group', d.group || '0');
    setValue('link-target', d.target || '_blank');
    var visible = document.getElementById('link-visible');
    if (visible) visible.checked = d.visible === '1';
    var submitEl = document.getElementById('link-submit');
    if (submitEl) submitEl.textContent = '保存修改';
  }
  function handleClick(event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var newBtn = t.closest('[data-link-new]');
    if (newBtn) {
      event.preventDefault();
      resetForm(newBtn.getAttribute('data-icon-default') || '');
      if (titleEl) titleEl.textContent = newBtn.getAttribute('data-new-title') || '新增链接';
      setOpen(true);
      return;
    }
    var editBtn = t.closest('[data-link-edit]');
    if (editBtn) {
      event.preventDefault();
      fillForm(editBtn);
      if (titleEl) titleEl.textContent = '编辑链接 #' + (editBtn.dataset.id || '');
      setOpen(true);
      return;
    }
    var closeBtn = t.closest('[data-link-close]');
    if (closeBtn) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (t === modal) setOpen(false);
  }
  /* 弹窗内的「上传图标」：AJAX 上传后把 URL 原地填回「图标地址」，不刷新页面、不丢已填字段 */
  function bindIconUpload() {
    var fileInput = document.getElementById('link-icon-file');
    var uploadBtn = document.getElementById('link-icon-upload');
    var urlInput = document.getElementById('link-icon');
    var statusEl = document.getElementById('link-icon-status');
    var form = document.getElementById('link-form');
    if (!fileInput || !uploadBtn || !urlInput || !form) return;
    uploadBtn.addEventListener('click', function (event) {
      event.preventDefault();
      if (!fileInput.files || fileInput.files.length === 0) {
        if (statusEl) statusEl.textContent = '请先选择图片文件';
        return;
      }
      var fd = new FormData();
      var csrf = form.querySelector('input[name=_csrf]');
      var slotInput = form.querySelector('input[name=slot]');
      fd.append('_csrf', csrf ? csrf.value : '');
      fd.append('slot', slotInput ? slotInput.value : 'home_panel');
      fd.append('icon', fileInput.files[0]);
      if (statusEl) statusEl.textContent = '上传中…';
      uploadBtn.disabled = true;
      // 1.0.28：fetch 默认 Accept 为通配值，服务端按 Accept 判断是否返回 JSON；
      // 不显式声明就会走 302 回跳，fetch 跟随拿到 200 整页 HTML，JSON 解析失败。
      // 注意：注释里不要写通配 Accept 的字面值（会含块注释结束符，打断整段脚本）。
      fetch('/admin/links/upload-icon', {
        method: 'POST',
        body: fd,
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest' },
      })
        /*
         * 1.0.26 修复：服务端在「会话失效 / CSRF 失败 / 体积超限」时会返回 HTML 页面或纯文本，
         * 直接 res.json() 会抛 SyntaxError 落进 catch，界面只剩「上传失败，请重试」，
         * 用户看不出真正原因。这里改成先读文本再尝试解析，并带上状态码。
         */
        .then(function (res) {
          return res.text().then(function (text) {
            var data = null;
            try { data = JSON.parse(text); } catch (e) { data = null; }
            return { status: res.status, data: data, text: text };
          });
        })
        .then(function (result) {
          uploadBtn.disabled = false;
          var data = result.data;
          if (result.status === 401) {
            if (statusEl) statusEl.textContent = '登录已失效，请刷新页面重新登录后再上传';
            return;
          }
          if (result.status === 413) {
            if (statusEl) statusEl.textContent = '图标不能超过 2MB，请压缩后再上传';
            return;
          }
          if (result.status === 403) {
            if (statusEl) statusEl.textContent = '安全校验失败（CSRF），请刷新页面后重试';
            return;
          }
          if (!data || !data.ok) {
            if (statusEl) statusEl.textContent = (data && data.error) || ('上传失败（HTTP ' + result.status + '），请重试');
            return;
          }
          urlInput.value = data.url;
          if (statusEl) statusEl.textContent = '已上传：' + data.url;
        })
        .catch(function (err) {
          uploadBtn.disabled = false;
          // 网络层失败才走到这里（断网、被拦截）；把原因也显示出来便于排查
          if (statusEl) statusEl.textContent = '上传失败：' + ((err && err.message) || '网络异常');
        });
    });
  }
  bindIconUpload();
  document.addEventListener('click', function (event) { handleClick(event); });
  if (modal.style.display === 'block') setOpen(true);
})();
`;

interface LinkFormProps {
  csrfToken: string;
  slot: 'header' | 'home_panel';
  groups: readonly LinkGroupRow[];
  editing: AdminLinkRow | undefined;
  values: LinkFormValues;
  idPrefix: string;
}

const LinkFormFields: FC<LinkFormProps> = (props) => {
  const { values } = props;
  const isHomePanel = props.slot === 'home_panel';
  return (
    <form method="post" action="/admin/links" autocomplete="off" id={props.idPrefix === 'link-' ? 'link-form' : undefined}>
      <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
      <input type="hidden" name="slot" value={props.slot} />
      {props.idPrefix === 'link-' ? (
        <input
          type="hidden"
          id="link-id"
          name="id"
          value={props.editing === undefined ? '' : String(props.editing.id)}
        />
      ) : props.editing === undefined ? null : (
        <input type="hidden" name="id" value={String(props.editing.id)} />
      )}
      <div class="form-group row">
        <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}title`}>
          标题
        </label>
        <div class="col-md-6">
          <input
            class="form-control"
            type="text"
            id={`${props.idPrefix}title`}
            name="title"
            value={values.title}
            maxlength={60}
            required
          />
        </div>
      </div>
      <div class="form-group row">
        <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}url`}>
          地址
        </label>
        <div class="col-md-8">
          <input
            class="form-control"
            type="text"
            id={`${props.idPrefix}url`}
            name="url"
            value={values.url}
            maxlength={2000}
            required
            placeholder="https://example.com 或 /t/1"
          />
        </div>
      </div>
      {isHomePanel ? (
        <div class="form-group row">
          <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}icon`}>
            图标地址
          </label>
          <div class="col-md-10">
            <input
              class="form-control"
              type="text"
              id={`${props.idPrefix}icon`}
              name="icon"
              value={values.icon}
              maxlength={500}
              placeholder="/media/icon/202612/xxxx.png 或 https://example.com/icon.png"
            />
            <div class="form-row align-items-center mt-2">
              <div class="col-md-6">
                <input
                  class="form-control-file form-control-sm"
                  type="file"
                  id={`${props.idPrefix}icon-file`}
                  accept="image/png,image/jpeg,image/webp,image/gif"
                />
              </div>
              <div class="col-md-3">
                <button class="btn btn-sm btn-outline-primary" type="button" id={`${props.idPrefix}icon-upload`}>
                  上传图标
                </button>
              </div>
            </div>
            <small class="form-text text-muted" id={`${props.idPrefix}icon-status`}>
              可上传 png / jpg / webp / gif（≤2MB，不支持 SVG），也可直接填 https 外链，留空显示默认图标。
            </small>
          </div>
        </div>
      ) : (
        <input type="hidden" name="icon" value="" />
      )}
      <div class="form-group row">
        <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}sort`}>
          排序（越大越前）
        </label>
        <div class="col-md-2">
          <input
            class="form-control"
            type="number"
            id={`${props.idPrefix}sort`}
            name="sort"
            value={values.sort}
            step={1}
          />
        </div>
      </div>
      {isHomePanel ? (
        <div class="form-group row">
          <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}group`}>
            所属分区
          </label>
          <div class="col-md-4">
            <select class="form-control" id={`${props.idPrefix}group`} name="group_id">
              <option value="0" selected={values.groupId === '0'}>
                未分组
              </option>
              {props.groups.map((group) => (
                <option value={String(group.id)} selected={values.groupId === String(group.id)}>
                  {group.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : (
        <input type="hidden" name="group_id" value="0" />
      )}
      <div class="form-group row">
        <label class="col-md-2 col-form-label text-right" for={`${props.idPrefix}target`}>
          打开方式
        </label>
        <div class="col-md-4">
          <select class="form-control" id={`${props.idPrefix}target`} name="target">
            <option value="_blank" selected={values.target !== '_self'}>
              新窗口
            </option>
            <option value="_self" selected={values.target === '_self'}>
              当前窗口
            </option>
          </select>
        </div>
      </div>
      <div class="form-group row">
        <label class="col-md-2 col-form-label text-right">前台显示</label>
        <div class="col-md-10">
          <div class="form-check">
            <input
              class="form-check-input"
              type="checkbox"
              id={`${props.idPrefix}visible`}
              name="visible"
              value="1"
              checked={values.visible}
            />
            <label class="form-check-label" for={`${props.idPrefix}visible`}>
              在前台显示
            </label>
          </div>
        </div>
      </div>
      <div class="form-group row mb-0">
        <label class="col-md-2 col-form-label" />
        <div class="col-md-6">
          <button class="btn btn-primary" type="submit" id="link-submit">
            {props.editing === undefined ? '确定' : '保存修改'}
          </button>
          {props.idPrefix === 'link-' ? (
            <a class="btn btn-secondary ml-2" href="/admin/links?slot=home_panel" data-link-close="1">
              取消
            </a>
          ) : props.editing === undefined ? null : (
            <a class="btn btn-outline-secondary ml-2" href={`/admin/links?slot=${props.slot}`}>
              取消编辑
            </a>
          )}
        </div>
      </div>
    </form>
  );
};

const LinkEditorCard: FC<LinksPageProps> = (props) => {
  const editing = props.editing;
  const slot: 'header' | 'home_panel' = props.slot === 'home_panel' ? 'home_panel' : 'header';
  const isHomePanel = slot === 'home_panel';

  const values: LinkFormValues =
    props.formValues ??
    (editing === undefined
      ? { ...EMPTY_VALUES, icon: props.uploadedIcon ?? '' }
      : {
          title: editing.title,
          url: editing.url,
          icon: editing.icon,
          sort: String(editing.sort),
          groupId: String(editing.group_id),
          target: editing.target,
          visible: editing.visible === 1,
        });

  const modalOpen = props.creating === true || editing !== undefined;
  const modalTitle = editing === undefined ? '新增链接' : `编辑链接 #${editing.id}`;

  return (
    <>
      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>
            {SLOT_LABELS[slot]}链接（{props.links.length} 条）
          </span>
          <a
            class="btn btn-sm btn-primary"
            href={`/admin/links?slot=${slot}&new=1`}
            data-link-new="1"
            data-new-title={isHomePanel ? '新增链接' : '新增顶部导航'}
            data-icon-default={props.uploadedIcon ?? ''}
          >
            {isHomePanel ? '新增链接' : '新增导航'}
          </a>
        </div>
        <div class="card-body p-0">
          {props.links.length === 0 ? (
            <p class="text-muted p-3 mb-0">该位置还没有链接，点击右上角按钮新增。</p>
          ) : (
            <table class="table table-sm table-striped mb-0">
              <thead>
                <tr>
                  <th style="width:52px">ID</th>
                  <th>标题</th>
                  <th>地址</th>
                  <th style="width:56px">排序</th>
                  <th style="width:64px">显示</th>
                  <th style="width:140px">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.links.map((link) => (
                  <tr>
                    <td>{link.id}</td>
                    <td>
                      {link.title}
                      {isHomePanel ? (
                        <div class="small text-muted">
                          分区：
                          {props.groups.find((group) => group.id === link.group_id)?.title ?? (link.group_id === 0 ? '未分组' : `#${link.group_id}`)}
                        </div>
                      ) : null}
                    </td>
                    <td class="small text-muted" style="word-break:break-all">
                      {link.url}
                    </td>
                    <td>{link.sort}</td>
                    <td>
                      <span class={link.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                        {link.visible === 1 ? '显示' : '隐藏'}
                      </span>
                    </td>
                    <td class="text-nowrap">
                      <a
                        class="btn btn-sm btn-outline-primary"
                        href={`/admin/links?slot=${slot}&edit=${link.id}`}
                        data-link-edit="1"
                        data-id={String(link.id)}
                        data-title={link.title}
                        data-url={link.url}
                        data-icon={link.icon}
                        data-sort={String(link.sort)}
                        data-group={String(link.group_id)}
                        data-target={link.target}
                        data-visible={link.visible === 1 ? '1' : '0'}
                      >
                        编辑
                      </a>
                      <form method="post" action="/admin/links/delete" class="d-inline">
                        <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                        <input type="hidden" name="id" value={String(link.id)} />
                        <input type="hidden" name="slot" value={slot} />
                        <button class="btn btn-sm btn-outline-danger ml-1" type="submit">
                          删除
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <>
          <div
            class={`modal fade${modalOpen ? ' show' : ''}`}
            id="link-modal"
            tabindex={-1}
            role="dialog"
            aria-labelledby="link-modal-title"
            aria-hidden={modalOpen ? 'false' : 'true'}
            style={modalOpen ? 'display:block' : 'display:none'}
          >
            <div class="modal-dialog modal-lg" role="document">
              <div class="modal-content">
                <div class="modal-header">
                  <h5 class="modal-title" id="link-modal-title">
                    {modalTitle}
                  </h5>
                  <button type="button" class="close" data-link-close="1" aria-label="关闭">
                    <span aria-hidden="true">&times;</span>
                  </button>
                </div>
                <div class="modal-body">
                  <LinkFormFields
                    csrfToken={props.csrfToken}
                    slot={slot}
                    groups={props.groups}
                    editing={editing}
                    values={values}
                    idPrefix="link-"
                  />
                </div>
              </div>
            </div>
          </div>
          <div
            class={`modal-backdrop fade${modalOpen ? ' show' : ''}`}
            id="link-modal-backdrop"
            style={modalOpen ? 'display:block' : 'display:none'}
          />
          <script dangerouslySetInnerHTML={{ __html: LINK_MODAL_SCRIPT }} />
      </>

      {isHomePanel ? (
        <div class="card">
          <div class="card-header">分区管理（首页图标墙）</div>
          <div class="card-body">
            {props.groups.length === 0 ? (
              <p class="text-muted">还没有分区。</p>
            ) : (
              <table class="table table-sm table-striped">
                <thead>
                  <tr>
                    <th style="width:52px">ID</th>
                    <th>名称 / 排序</th>
                    <th style="width:90px">链接数</th>
                    <th style="width:150px">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {props.groups.map((group) => (
                    <tr>
                      <td>{group.id}</td>
                      <td>
                        <form method="post" action="/admin/links/groups" class="form-inline">
                          <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                          <input type="hidden" name="action" value="save" />
                          <input type="hidden" name="id" value={String(group.id)} />
                          <input class="form-control form-control-sm mr-2" type="text" name="title" value={group.title} maxlength={40} required />
                          <input class="form-control form-control-sm mr-2" type="number" name="sort" value={String(group.sort)} step={1} style="width:90px" />
                          <button class="btn btn-sm btn-outline-primary" type="submit">
                            保存
                          </button>
                        </form>
                      </td>
                      <td>{props.groupCounts.get(group.id) ?? 0}</td>
                      <td>
                        <form method="post" action="/admin/links/groups">
                          <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                          <input type="hidden" name="action" value="delete" />
                          <input type="hidden" name="id" value={String(group.id)} />
                          <button class="btn btn-sm btn-outline-danger" type="submit">
                            删除分区
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <form method="post" action="/admin/links/groups" autocomplete="off" class="form-inline mt-2">
              <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
              <input type="hidden" name="action" value="save" />
              <input class="form-control form-control-sm mr-2" type="text" name="title" maxlength={40} placeholder="新分区名称" required />
              <input class="form-control form-control-sm mr-2" type="number" name="sort" value="0" step={1} style="width:90px" />
              <button class="btn btn-sm btn-primary" type="submit">
                新增分区
              </button>
            </form>
            <p class="text-muted small mt-2 mb-0">删除分区不会删除链接，其下链接会转为「未分组」。</p>
          </div>
        </div>
      ) : null}
    </>
  );
};

export const LinksPage: FC<LinksPageProps> = (props) => {
  return (
    <AdminLayout
      title="链接管理"
      active="links"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
      {...(props.notice === undefined ? {} : { notice: props.notice })}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      <div class="btn-group admin-tabs" role="group">
        <a class={`btn btn-sm ${props.slot === 'header' ? 'btn-primary active' : 'btn-outline-secondary'}`} href="/admin/links?slot=header">
          顶部导航
        </a>
        <a
          class={`btn btn-sm ${props.slot === 'home_panel' ? 'btn-primary active' : 'btn-outline-secondary'}`}
          href="/admin/links?slot=home_panel"
        >
          首页图标墙
        </a>
        <a
          class={`btn btn-sm ${props.slot === 'friendlink' ? 'btn-primary active' : 'btn-outline-secondary'}`}
          href="/admin/links?slot=friendlink"
        >
          友情链接
        </a>
      </div>

      {props.slot === 'friendlink' ? (
        <FriendLinksCard
          csrfToken={props.csrfToken}
          links={props.friendLinks ?? []}
          {...(props.friendLinkEditing === undefined ? {} : { editing: props.friendLinkEditing })}
          {...(props.friendLinkFormValues === undefined ? {} : { formValues: props.friendLinkFormValues })}
          {...(props.friendLinkError === undefined ? {} : { error: props.friendLinkError })}
        />
      ) : (
        <LinkEditorCard {...props} />
      )}
    </AdminLayout>
  );
};
