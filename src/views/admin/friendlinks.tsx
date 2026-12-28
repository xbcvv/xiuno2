/**
 * 链接管理页的「友情链接」卡片（第三个 tab）。
 *
 * 旧站友链是插件里一段 `名称|网址` 文本；这里做成表格式增删改，
 * 前台页脚读取同一张 `friendlinks` 表，保存即生效。
 *
 * 1.0.26：新增/编辑改为弹窗（与顶部导航、首页图标墙一致），不再在页面下方常驻表单。
 */

import type { FC } from 'hono/jsx';
import type { FriendLinkAdminRow } from '../../admin/friendlinks.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';

export interface FriendLinkFormValues {
  readonly name: string;
  readonly url: string;
  readonly sort: string;
}

export interface FriendLinksCardProps {
  csrfToken: string;
  links: readonly FriendLinkAdminRow[];
  editing?: FriendLinkAdminRow | undefined;
  formValues?: FriendLinkFormValues | undefined;
  error?: string | undefined;
}

const FRIENDLINK_MODAL_SCRIPT = `
(function () {
  var modal = document.getElementById('friendlink-modal');
  if (!modal) return;
  var backdrop = document.getElementById('friendlink-modal-backdrop');
  var titleEl = document.getElementById('friendlink-modal-title');
  var idInput = document.getElementById('friendlink-id');
  function setOpen(open) {
    modal.style.display = open ? 'block' : 'none';
    modal.classList.toggle('show', open);
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (backdrop) {
      backdrop.style.display = open ? 'block' : 'none';
      backdrop.classList.toggle('show', open);
    }
    document.body.classList.toggle('modal-open', open);
  }
  function set(id, value) { var el = document.getElementById(id); if (el) el.value = value; }
  function fill(el, isNew) {
    var d = el ? el.dataset : {};
    if (idInput) idInput.value = isNew ? '' : (d.id || '');
    set('friendlink-name', isNew ? '' : (d.name || ''));
    set('friendlink-url', isNew ? '' : (d.url || ''));
    set('friendlink-sort', isNew ? '0' : (d.sort || '0'));
    if (titleEl) titleEl.textContent = isNew ? '新增友链' : '编辑友链 #' + (d.id || '');
    var submitEl = document.getElementById('friendlink-submit');
    if (submitEl) submitEl.textContent = isNew ? '确定' : '保存修改';
  }
  function handleClick(event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var newBtn = t.closest('[data-friendlink-new]');
    if (newBtn) { event.preventDefault(); fill(null, true); setOpen(true); return; }
    var editBtn = t.closest('[data-friendlink-edit]');
    if (editBtn) { event.preventDefault(); fill(editBtn, false); setOpen(true); return; }
    if (t.closest('[data-friendlink-close]')) { event.preventDefault(); setOpen(false); return; }
    if (t === modal) setOpen(false);
  }
  document.addEventListener('click', function (event) { handleClick(event); });
  if (modal.style.display === 'block') setOpen(true);
})();
`;

export const FriendLinksCard: FC<FriendLinksCardProps> = (props) => {
  const editing = props.editing;
  const modalOpen = editing !== undefined || props.formValues !== undefined;
  const values: FriendLinkFormValues =
    props.formValues ??
    (editing === undefined
      ? { name: '', url: '', sort: '0' }
      : { name: editing.name, url: editing.url, sort: String(editing.sort) });

  return (
    <>
      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>友情链接（{props.links.length} 条，显示在页脚）</span>
          <a class="btn btn-sm btn-primary" href="/admin/links?slot=friendlink&new=1" data-friendlink-new="1">
            新增友链
          </a>
        </div>
        <div class="card-body p-0">
          {props.links.length === 0 ? (
            <p class="text-muted p-3 mb-0">还没有友链，点击右上角「新增友链」添加，保存后前台页脚立即出现。</p>
          ) : (
            <table class="table table-sm table-striped mb-0">
              <thead>
                <tr>
                  <th style="width:52px">ID</th>
                  <th>名称</th>
                  <th>地址</th>
                  <th style="width:60px">排序</th>
                  <th style="width:150px">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.links.map((link) => (
                  <tr>
                    <td>{link.id}</td>
                    <td>{link.name}</td>
                    <td class="small text-muted" style="word-break:break-all">
                      {link.url}
                    </td>
                    <td>{link.sort}</td>
                    <td class="text-nowrap">
                      <a
                        class="btn btn-sm btn-outline-primary"
                        href={`/admin/links?slot=friendlink&edit=${link.id}`}
                        data-friendlink-edit="1"
                        data-id={String(link.id)}
                        data-name={link.name}
                        data-url={link.url}
                        data-sort={String(link.sort)}
                      >
                        编辑
                      </a>
                      <form method="post" action="/admin/links/friendlink/delete" class="d-inline">
                        <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                        <input type="hidden" name="id" value={String(link.id)} />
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

      <div
        class={`modal fade${modalOpen ? ' show' : ''}`}
        id="friendlink-modal"
        tabindex={-1}
        role="dialog"
        aria-labelledby="friendlink-modal-title"
        aria-hidden={modalOpen ? 'false' : 'true'}
        style={modalOpen ? 'display:block' : 'display:none'}
      >
        <div class="modal-dialog" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="friendlink-modal-title">
                {editing === undefined ? '新增友链' : `编辑友链 #${editing.id}`}
              </h5>
              <button type="button" class="close" data-friendlink-close="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              {props.error === undefined ? null : (
                <div class="alert alert-danger py-2" role="alert">
                  {props.error}
                </div>
              )}
              <form method="post" action="/admin/links/friendlink" autocomplete="off">
                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                <input type="hidden" id="friendlink-id" name="id" value={editing === undefined ? '' : String(editing.id)} />
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="friendlink-name">
                    名称
                  </label>
                  <div class="col-md-8">
                    <input class="form-control" id="friendlink-name" name="name" value={values.name} maxlength={40} required />
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="friendlink-url">
                    地址
                  </label>
                  <div class="col-md-8">
                    <input class="form-control" id="friendlink-url" name="url" value={values.url} placeholder="https://example.com" required />
                    <small class="form-text text-muted">支持 http(s) 绝对地址，或以 / 开头的站内路径。</small>
                  </div>
                </div>
                <div class="form-group row">
                  <label class="col-md-3 col-form-label text-right" for="friendlink-sort">
                    排序
                  </label>
                  <div class="col-md-3">
                    <input class="form-control" id="friendlink-sort" name="sort" type="number" value={values.sort} step={1} />
                  </div>
                  <div class="col-md-5">
                    <small class="form-text text-muted">数字小的排前面。</small>
                  </div>
                </div>
                <div class="form-group row mb-0">
                  <div class="col-md-10 offset-md-2">
                    <button class="btn btn-primary" type="submit" id="friendlink-submit">
                      {editing === undefined ? '确定' : '保存修改'}
                    </button>
                    <button class="btn btn-outline-secondary ml-2" type="button" data-friendlink-close="1">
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
        id="friendlink-modal-backdrop"
        style={modalOpen ? 'display:block' : 'display:none'}
      />

      <script dangerouslySetInnerHTML={{ __html: FRIENDLINK_MODAL_SCRIPT }} />
    </>
  );
};
