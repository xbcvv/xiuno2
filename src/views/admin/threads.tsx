/**
 * 后台「主题运营」页（v1.0.20）：精华 / 置顶 / 标题高亮。
 *
 * 交互照旧站 mod 系列（`mod_digest.htm` / `mod_top.htm` 都是「选中列表项 → 弹窗单选 → 提交」），
 * 本项目把三类属性收进同一张卡片：
 * - 列表带勾选框，一次可以选多条做**批量**设置（批量只写被选中的那几项，未填的不动）；
 * - 单条「管理」按钮直接带出该主题的当前值，改完即存。
 *
 * 全部 POST + CSRF；字段名与路由
 * （`/admin/threads/mods`、`/admin/threads/mods/batch`）一一对应。
 */

import type { FC } from 'hono/jsx';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { DIGEST_MAX, MOD_LIST_PAGE_SIZE, type ModFilter, type ModThreadPage } from '../../admin/thread-mods.js';
import { AdminLayout } from './layout.js';
import { formatDateTime } from '../utils.js';

export interface ThreadModsPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  page: ModThreadPage;
  filter: ModFilter;
  moddedOptions: readonly number[];
  hlightOptions: readonly { readonly color: string; readonly label: string }[];
  notice?: string | undefined;
  error?: string | undefined;
}

/** 精华等级下拉项（0 取消精华 / 1–3 级） */
function digestOptions(): ReadonlyArray<{ value: string; label: string }> {
  const list: Array<{ value: string; label: string }> = [{ value: '0', label: '取消精华' }];
  for (let level = 1; level <= DIGEST_MAX; level += 1) {
    const name = ['一级精华', '二级精华', '三级精华'][level - 1] ?? `精华 ${level}`;
    list.push({ value: String(level), label: name });
  }
  return list;
}

/** 置顶选项（旧站 mod_top.htm 的三个值） */
const TOP_OPTIONS = [
  { value: '0', label: '不置顶' },
  { value: '1', label: '版块置顶' },
  { value: '3', label: '全局置顶' },
] as const;

const DIGEST_OPTIONS = digestOptions();

const FILTER_LINKS: ReadonlyArray<{ id: ModFilter; label: string }> = [
  { id: 'all', label: '全部主题' },
  { id: 'digest', label: '精华' },
  { id: 'top', label: '置顶' },
  { id: 'hlight', label: '标题高亮' },
];

/** 页面脚本：勾选计数、选中行高亮、单条管理弹窗回填 */
const MODS_SCRIPT = `
(function () {
  var form = document.getElementById('mods-batch-form');
  var counter = document.getElementById('mods-selected-count');
  var all = document.getElementById('mods-check-all');
  function boxes() { return Array.prototype.slice.call(document.querySelectorAll('input[name="tids"]')); }
  function refresh() {
    var checked = boxes().filter(function (el) { return el.checked; });
    if (counter) counter.textContent = String(checked.length);
    boxes().forEach(function (el) {
      var row = el.closest('tr');
      if (row) row.classList.toggle('table-active', el.checked);
    });
    if (all) all.checked = checked.length > 0 && checked.length === boxes().length;
  }
  document.addEventListener('change', function (event) {
    var t = event.target;
    if (!t) return;
    if (t.id === 'mods-check-all') {
      boxes().forEach(function (el) { el.checked = t.checked; });
    }
    if (t.name === 'tids' || t.id === 'mods-check-all') refresh();
  });
  var modal = document.getElementById('mods-single-modal');
  var backdrop = document.getElementById('mods-single-modal-backdrop');
  function openModal(open) {
    if (!modal) return;
    modal.style.display = open ? 'block' : 'none';
    modal.classList.toggle('show', open);
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (backdrop) {
      backdrop.style.display = open ? 'block' : 'none';
      backdrop.classList.toggle('show', open);
    }
    document.body.classList.toggle('modal-open', open);
  }
  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var manage = t.closest('[data-mod-edit]');
    if (!manage) return;
    event.preventDefault();
    var d = manage.dataset;
    var set = function (id, value) { var el = document.getElementById(id); if (el) el.value = value; };
    set('mod-tid', d.tid || '');
    set('mod-digest', d.digest || '0');
    set('mod-top', d.top || '0');
    set('mod-hlight', d.hlight || '');
    var boldBox = document.getElementById('mod-hlight-bold');
    if (boldBox) boldBox.checked = d.bold === '1';
    var hcolor = document.getElementById('mod-hlight-color');
    if (hcolor) hcolor.value = /^#[0-9a-fA-F]{6}$/.test(d.hlight || '') ? d.hlight : '#FF0000';
    var label = document.getElementById('mod-single-subject');
    if (label) label.textContent = d.subject || ('#' + (d.tid || ''));
    boxes().forEach(function (el) { el.checked = false; });
    refresh();
    openModal(true);
  });
  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-mod-reset]') || t === modal) {
      event.preventDefault();
      openModal(false);
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && modal && modal.style.display === 'block') openModal(false);
  });
  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var swatch = t.closest('[data-hlight-color]');
    if (swatch) {
      event.preventDefault();
      var color = swatch.getAttribute('data-hlight-color') || '';
      var target = swatch.getAttribute('data-hlight-target') || 'single';
      var input = document.getElementById(target === 'batch' ? 'batch-hlight' : 'mod-hlight');
      if (input) input.value = color;
      if (target !== 'batch') {
        var picker = document.getElementById('mod-hlight-color');
        if (picker && /^#[0-9a-fA-F]{6}$/.test(color)) picker.value = color;
      }
    }
  });
  if (form) form.addEventListener('submit', function (ev) {
    var checked = boxes().filter(function (el) { return el.checked; }).length;
    if (checked === 0) {
      ev.preventDefault();
      alert('请先勾选要修改的主题');
      return false;
    }
  });
  refresh();
})();
`;

const BadgeDigest: FC<{ level: number }> = (props) => {
  if (props.level <= 0) return null;
  const labels = ['一级精华', '二级精华', '三级精华'];
  const styles = ['info', 'warning', 'danger'];
  const index = Math.min(3, Math.max(1, props.level)) - 1;
  return <span class={`badge badge-${styles[index]}`}>{labels[index]}</span>;
};

const BadgeTop: FC<{ top: number }> = (props) => {
  if (props.top === 3) return <span class="badge badge-danger">全局置顶</span>;
  if (props.top >= 1) return <span class="badge badge-warning">版块置顶</span>;
  return <span class="text-muted small">—</span>;
};

export const ThreadModsPage: FC<ThreadModsPageProps> = (props) => {
  const { page } = props;
  const query = (target: number): string =>
    `/admin/threads/mods?filter=${props.filter}&page=${target}`;

  return (
    <AdminLayout
      title="主题运营"
      active="threads"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
    >
      {props.notice === undefined ? null : <div class="alert alert-success">{props.notice}</div>}
      {props.error === undefined ? null : <div class="alert alert-danger">{props.error}</div>}

      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center">
          <div>
            <b>主题运营</b>
            <span class="text-muted small ml-2">精华等级 / 置顶范围 / 标题颜色，改完立即在前台生效</span>
          </div>
          <span class="text-muted small">
            已选 <b id="mods-selected-count">0</b> 条
          </span>
        </div>
        <div class="card-body">
          <ul class="nav nav-pills mb-3">
            {FILTER_LINKS.map((item) => (
              <li class="nav-item">
                <a
                  class={`nav-link${props.filter === item.id ? ' active' : ''}`}
                  href={`/admin/threads/mods?filter=${item.id}`}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>

          <form id="mods-batch-form" method="post" action="/admin/threads/mods/batch">
            <input type="hidden" name="_csrf" value={props.csrfToken} />

            <div class="form-row align-items-end mb-3">
              <div class="col-md-3 mb-2">
                <label class="small text-muted mb-1" for="batch-digest">
                  精华等级
                </label>
                <select class="form-control form-control-sm" id="batch-digest" name="digest">
                  <option value="">不修改</option>
                  {DIGEST_OPTIONS.map((option) => (
                    <option value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div class="col-md-3 mb-2">
                <label class="small text-muted mb-1" for="batch-top">
                  置顶
                </label>
                <select class="form-control form-control-sm" id="batch-top" name="top">
                  <option value="">不修改</option>
                  {TOP_OPTIONS.map((option) => (
                    <option value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div class="col-md-3 mb-2">
                <label class="small text-muted mb-1" for="batch-hlight">
                  标题颜色
                </label>
                <div class="input-group input-group-sm">
                  <input
                    class="form-control"
                    id="batch-hlight"
                    name="hlight"
                    placeholder="#FF0000 或留空不修改"
                    maxlength={7}
                  />
                  <button class="btn btn-outline-secondary" type="button" data-hlight-color="" data-hlight-target="batch">
                    清除
                  </button>
                </div>
              </div>
              <div class="col-md-2 mb-2">
                <label class="small text-muted mb-1" for="batch-hlight-bold">
                  加粗
                </label>
                <select class="form-control form-control-sm" id="batch-hlight-bold" name="hlight_bold">
                  <option value="">不修改</option>
                  <option value="1">加粗</option>
                  <option value="0">不加粗</option>
                </select>
              </div>
              <div class="col-md-1 mb-2">
                <button class="btn btn-primary btn-sm btn-block" type="submit">
                  批量应用
                </button>
              </div>
            </div>
            <div class="mb-3">
              {props.hlightOptions.map((option) => (
                <button
                  type="button"
                  class="btn btn-sm btn-outline-secondary mr-1 mb-1"
                  data-hlight-color={option.color}
                  data-hlight-target="batch"
                  title={option.color}
                >
                  <i
                    class="d-inline-block rounded mr-1"
                    style={`width:12px;height:12px;background:${option.color};vertical-align:middle`}
                  />
                  {option.label}
                </button>
              ))}
              <span class="text-muted small ml-1">点色块填入颜色，「清除」置空</span>
            </div>

            <div class="table-responsive">
              <table class="table table-sm table-hover mb-0">
                <thead>
                  <tr>
                    <th width="32">
                      <input type="checkbox" id="mods-check-all" title="全选本页" />
                    </th>
                    <th width="70">ID</th>
                    <th>标题</th>
                    <th width="110">版块</th>
                    <th width="90">作者</th>
                    <th width="120">精华</th>
                    <th width="110">置顶</th>
                    <th width="90">标题色</th>
                    <th width="150">最后回复</th>
                    <th width="80">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {page.threads.length === 0 ? (
                    <tr>
                      <td colSpan={10} class="text-muted text-center py-4">
                        没有符合条件的主题。
                      </td>
                    </tr>
                  ) : (
                    page.threads.map((thread) => (
                      <tr>
                        <td>
                          <input type="checkbox" name="tids" value={thread.tid} />
                        </td>
                        <td class="text-muted">#{thread.tid}</td>
                        <td class="break-all">
                          <a href={`/t/${thread.tid}`} target="_blank" rel="noopener">
                            {thread.subject === '' ? `主题 ${thread.tid}` : thread.subject}
                          </a>
                        </td>
                        <td class="text-truncate" title={thread.forumName}>
                          {thread.forumName === '' ? `版块 ${thread.fid}` : thread.forumName}
                        </td>
                        <td class="text-truncate">{thread.username === '' ? '匿名' : thread.username}</td>
                        <td>
                          <BadgeDigest level={thread.digest} />
                          {thread.digest <= 0 ? <span class="text-muted small">—</span> : null}
                        </td>
                        <td>
                          <BadgeTop top={thread.top} />
                        </td>
                        <td>
                          {thread.hlight === '' ? (
                            <span class="text-muted small">—</span>
                          ) : (
                            <span class="d-inline-flex align-items-center">
                              <i
                                class="d-inline-block border rounded mr-1"
                                style={`width:14px;height:14px;background:${thread.hlight}`}
                              />
                              <code class="small">{thread.hlight}</code>
                              {thread.hlight_bold === 1 ? <span class="badge badge-secondary ml-1">粗</span> : null}
                            </span>
                          )}
                        </td>
                        <td class="text-muted small">{formatDateTime(thread.last_date)}</td>
                        <td>
                          <button
                            type="button"
                            class="btn btn-sm btn-outline-primary"
                            data-mod-edit="1"
                            data-tid={String(thread.tid)}
                            data-digest={String(thread.digest)}
                            data-top={String(thread.top)}
                            data-hlight={thread.hlight}
                            data-bold={String(thread.hlight_bold)}
                            data-subject={thread.subject}
                          >
                            管理
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </form>

          {page.pageCount > 1 ? (
            <nav class="mt-3">
              <ul class="pagination pagination-sm justify-content-center flex-wrap mb-0">
                <li class={`page-item${page.page <= 1 ? ' disabled' : ''}`}>
                  <a class="page-link" href={query(Math.max(1, page.page - 1))}>
                    上一页
                  </a>
                </li>
                <li class="page-item disabled">
                  <span class="page-link">
                    {page.page} / {page.pageCount}（共 {page.total} 条，每页 {MOD_LIST_PAGE_SIZE}）
                  </span>
                </li>
                <li class={`page-item${page.page >= page.pageCount ? ' disabled' : ''}`}>
                  <a class="page-link" href={query(Math.min(page.pageCount, page.page + 1))}>
                    下一页
                  </a>
                </li>
              </ul>
            </nav>
          ) : (
            <div class="text-muted small mt-3">
              共 {page.total} 条，每页 {MOD_LIST_PAGE_SIZE} 条
            </div>
          )}
        </div>
      </div>

      {/* ==================== 单条「管理」弹窗（v1.0.24：由行内卡片改为弹窗） ==================== */}
      <div
        class="modal fade"
        id="mods-single-modal"
        tabindex={-1}
        role="dialog"
        aria-labelledby="mods-single-title"
        aria-hidden="true"
        style="display:none"
      >
        <div class="modal-dialog modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="mods-single-title">
                管理主题 <span class="text-muted small" id="mod-single-subject"></span>
              </h5>
              <button type="button" class="close" data-mod-reset="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              <form method="post" id="mod-single-form" action={`/admin/threads/mods?filter=${props.filter}&page=${page.page}`}>
                <input type="hidden" name="_csrf" value={props.csrfToken} />
                <input type="hidden" name="tid" id="mod-tid" value="" />
                <div class="form-group">
                  <label class="small text-muted mb-1" for="mod-digest">
                    精华等级
                  </label>
                  <select class="form-control form-control-sm" id="mod-digest" name="digest">
                    {DIGEST_OPTIONS.map((option) => (
                      <option value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
                <div class="form-group">
                  <label class="small text-muted mb-1" for="mod-top">
                    置顶
                  </label>
                  <select class="form-control form-control-sm" id="mod-top" name="top">
                    {TOP_OPTIONS.map((option) => (
                      <option value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
                <div class="form-group">
                  <label class="small text-muted mb-1" for="mod-hlight">
                    标题颜色
                  </label>
                  <div class="input-group input-group-sm">
                    <input class="form-control" id="mod-hlight" name="hlight" placeholder="#FF0000，留空取消" maxlength={7} />
                    <input
                      class="form-control"
                      type="color"
                      id="mod-hlight-color"
                      value="#FF0000"
                      oninput="var t=document.getElementById('mod-hlight'); if(t) t.value=this.value.toUpperCase();"
                      style="max-width:56px"
                    />
                    <div class="input-group-append">
                      <button class="btn btn-outline-secondary" type="button" data-hlight-color="" data-hlight-target="single">
                        清除
                      </button>
                    </div>
                  </div>
                  <div class="form-check form-check-inline mt-2">
                    <input class="form-check-input" type="checkbox" id="mod-hlight-bold" name="hlight_bold" value="1" />
                    <label class="form-check-label small" for="mod-hlight-bold">
                      标题加粗
                    </label>
                  </div>
                </div>
              </form>
            </div>
            <div class="modal-footer">
              <button class="btn btn-outline-secondary btn-sm" type="button" data-mod-reset="1">
                取消
              </button>
              <button class="btn btn-primary btn-sm" type="submit" form="mod-single-form" id="mod-single-submit">
                保存
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="modal-backdrop fade" id="mods-single-modal-backdrop" style="display:none" />

      <div class="card mt-3">
        <div class="card-header">说明</div>
        <div class="card-body small text-muted">
          <p class="mb-1">
            <b>精华</b>：0 取消，1–3 级在列表标题前显示钻石图标（淡蓝 / 金 / 红），并计入作者「精华数」。
          </p>
          <p class="mb-1">
            <b>置顶</b>：版块置顶只在所属版块顶部显示，全局置顶在首页与所有版块顶部显示；置顶值 0 / 1 / 3
            与原站一致。
          </p>
          <p class="mb-1">
            <b>标题颜色 / 加粗</b>：颜色只能填 <code>#RRGGBB</code> 或 <code>#RGB</code>；勾「加粗」同时输出
            <code>font-weight:700</code>。两者都受「设置 → 高亮 → 启用高亮」总开关控制，关闭后所有标题恢复默认样式。
          </p>
          <p class="mb-0">
            批量应用时，只写入你填了的那一项；留空/选「不修改」的项保持原值。旧站遗留的档位值（1–5）会按
            「设置 → 高亮」里的 5 档配色自动解释，无需手工转换。
          </p>
        </div>
      </div>

      <script dangerouslySetInnerHTML={{ __html: MODS_SCRIPT }} />
    </AdminLayout>
  );
};
