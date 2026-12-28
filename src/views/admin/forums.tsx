/**
 * 后台「版块管理」页：列表 + 弹窗式新建/编辑（与链接管理同一套弹窗交互）。
 *
 * 弹窗内字段：
 * - 版块基本信息：名称、简介、公告、排序、前台显示（照旧站 `forum_update.htm` 字段顺序）；
 * - 本版块的标签（旧站 `xn_tag` 插件）：弹窗下半部逐条维护——名称、颜色、排序、是否启用，
 *   可新增/删除。**标签按版块隔离**，这里只显示/操作当前版块的标签（各版块互不相通）。
 *
 * 版块顶部横幅已迁到「轮播图」页统一管理（v1.0.14，`banners` 表，kind='forum'）。
 */

import type { FC } from 'hono/jsx';
import type { ForumAdminRow } from '../../admin/forums.js';
import type { TagAdminRow } from '../../tags.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminLayout } from './layout.js';

export interface ForumFormValues {
  readonly fid: string;
  readonly name: string;
  readonly brief: string;
  readonly announcement: string;
  readonly orderby: string;
  readonly visible: boolean;
  /** 版块图标（v1.0.19）：站内 /img/forum/... 或 https 外链，空 = 默认图标 */
  readonly icon: string;
}

export interface TagFormValues {
  readonly tagid: string;
  readonly name: string;
  readonly rank: string;
  readonly style: string;
  readonly visible: boolean;
}

export interface ForumsPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  forums: readonly ForumAdminRow[];
  /** 正在编辑的版块（?edit=fid） */
  editing?: ForumAdminRow | undefined;
  /** 正在编辑的版块的全部标签（含禁用项） */
  editingTags?: readonly TagAdminRow[] | undefined;
  /** 校验失败时回填（优先于 editing） */
  formValues?: ForumFormValues | undefined;
  /** 标签保存失败时回填 */
  tagFormValues?: TagFormValues | undefined;
  /** 弹窗是否默认打开（?new=1 或 ?edit=fid 或校验失败） */
  modalOpen: boolean;
  notice?: string | undefined;
  error?: string | undefined;
  tagError?: string | undefined;
}

const EMPTY_VALUES: ForumFormValues = {
  fid: '',
  name: '',
  brief: '',
  announcement: '',
  orderby: '0',
  visible: true,
  icon: '',
};

/** 版块默认图标（旧站 view/img/forum.png；这里放项目自带图标） */
export const DEFAULT_FORUM_ICON = '/static/img/forum.png';

/** 标签颜色下拉（与 src/tags.ts 的 TAG_STYLES 一致；这里只做展示） */
const TAG_STYLE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: '默认（灰）' },
  { value: 'primary', label: '蓝色' },
  { value: 'success', label: '绿色' },
  { value: 'danger', label: '红色' },
  { value: 'warning', label: '橙色' },
  { value: 'info', label: '天蓝' },
  { value: 'dark', label: '黑色' },
  { value: 'secondary', label: '灰色' },
  { value: 'light', label: '亮色' },
];

/** 弹窗脚本：新建/编辑/关闭，以及标签区按版块刷新 */
const FORUM_MODAL_SCRIPT = `
(function () {
  var modal = document.getElementById('forum-modal');
  if (!modal) return;
  var backdrop = document.getElementById('forum-modal-backdrop');
  var titleEl = document.getElementById('forum-modal-title');
  var fidInput = document.getElementById('forum-fid');
  var tagsBox = document.getElementById('forum-tags-box');
  var tagsEmpty = document.getElementById('forum-tags-empty');
  var tagList = document.getElementById('forum-tag-list');
  var tagForm = document.getElementById('forum-tag-form');
  var forumForm = document.getElementById('forum-form');
  var tagIdInput = document.getElementById('tag-id');
  var tagTitleEl = document.getElementById('forum-tag-form-title');

  function setOpen(open) {
    modal.style.display = open ? 'block' : 'none';
    modal.classList.toggle('show', open);
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (backdrop) {
      backdrop.style.display = open ? 'block' : 'none';
      backdrop.classList.toggle('show', open);
    }
    /* v1.0.18：补上 Bootstrap 4 原生弹窗的 body 锁滚类。缺这个类时
       “.modal-open .modal” 的 overflow-y:auto 不生效，弹窗再高也只能被裁在视口里。 */
    document.body.classList.toggle('modal-open', open);
  }
  function setValue(id, value) {
    var el = document.getElementById(id);
    if (el) el.value = value;
  }
  function setChecked(id, value) {
    var el = document.getElementById(id);
    if (el) el.checked = value;
  }
  function showTags() {
    /* 新增版块也显示标签区（v1.0.15 起）：可先加标签，保存版块后再归属 */
    if (tagsBox) tagsBox.style.display = '';
  }
  /* 新版块（尚未保存，无 fid）的标签先暂存在内存，等版块保存后再一起提交 */
  var pendingTags = [];
  var pendingEditIndex = null;
  function renderPendingTags() {
    if (!tagList) return;
    tagList.innerHTML = '';
    pendingTags.forEach(function (tag, i) {
      var tr = document.createElement('tr');
      var style = tag.style ? 'badge badge-' + tag.style : 'badge badge-light border';
      tr.innerHTML =
        '<td class="text-muted">（待保存）</td>' +
        '<td><span class="' + style + '">' + escapeHtml(tag.name) + '</span></td>' +
        '<td>' + tag.rank + '</td>' +
        '<td>' + (tag.visible ? '<span class="badge badge-success">启用</span>' : '<span class="badge badge-secondary">停用</span>') + '</td>' +
        '<td class="text-nowrap">' +
          '<button type="button" class="btn btn-sm btn-outline-primary" data-pending-edit="' + i + '">编辑</button>' +
          '<button type="button" class="btn btn-sm btn-outline-danger ml-1" data-tag-remove="' + i + '">删除</button>' +
        '</td>';
      tagList.appendChild(tr);
    });
    if (tagsEmpty) tagsEmpty.style.display = pendingTags.length === 0 ? '' : 'none';
    syncPendingField();
  }
  function resetTagForm() {
    pendingEditIndex = null;
    setValue('tag-id', '');
    setValue('tag-name', '');
    setValue('tag-rank', '0');
    setValue('tag-style', '');
    setChecked('tag-visible', true);
    if (tagTitleEl) tagTitleEl.textContent = '新增标签';
  }
  function fillTagForm(el) {
    var d = el.dataset;
    setValue('tag-id', d.tagid || '');
    setValue('tag-name', d.name || '');
    setValue('tag-rank', d.rank || '0');
    setValue('tag-style', d.style || '');
    setChecked('tag-visible', d.visible === '1');
    if (tagTitleEl) tagTitleEl.textContent = '编辑标签 #' + (d.tagid || '');
  }
  function fillForum(el) {
    var d = el.dataset;
    setValue('forum-fid', d.fid || '');
    setValue('forum-name', d.name || '');
    setValue('forum-brief', d.brief || '');
    setValue('forum-announcement', d.announcement || '');
    setValue('forum-orderby', d.orderby || '0');
    setChecked('forum-visible', d.visible === '1');
    setForumIcon(d.icon || '');
    var submit = document.getElementById('forum-submit');
    if (submit) submit.textContent = '保存修改';
    if (titleEl) titleEl.textContent = '编辑版块 #' + (d.fid || '');
    var fidEl = document.getElementById('forum-tag-fid');
    if (fidEl) fidEl.value = d.fid || '';
    pendingTags = [];
    // 标签区按版块从服务端取（每个版块标签互不相通）
    resetTagForm();
    if (tagList) tagList.innerHTML = '';
    if (tagsEmpty) tagsEmpty.style.display = '';
    showTags();
    if (d.fid !== undefined && d.fid !== '') loadTags(d.fid);
  }
  function resetForum() {
    setValue('forum-fid', '');
    setValue('forum-name', '');
    setValue('forum-brief', '');
    setValue('forum-announcement', '');
    setValue('forum-orderby', '0');
    setChecked('forum-visible', true);
    setForumIcon('');
    var submit = document.getElementById('forum-submit');
    if (submit) submit.textContent = '确定';
    if (titleEl) titleEl.textContent = '新增版块';
    var fidEl = document.getElementById('forum-tag-fid');
    if (fidEl) fidEl.value = '';
    pendingTags = [];
    showTags();
    renderPendingTags();
    resetTagForm();
    syncPendingField();
  }
  function loadTags(fid) {
    if (!tagList) return;
    fetch('/admin/forums/tags?fid=' + encodeURIComponent(fid), { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || data.ok !== true) return;
        tagList.innerHTML = '';
        (data.tags || []).forEach(function (tag) {
          var tr = document.createElement('tr');
          var style = tag.style ? 'badge badge-' + tag.style : 'badge badge-light border';
          tr.innerHTML =
            '<td class="text-muted">' + tag.tagid + '</td>' +
            '<td><span class="' + style + '">' + escapeHtml(tag.name) + '</span></td>' +
            '<td>' + tag.rank + '</td>' +
            '<td>' + (tag.visible === 1 ? '<span class="badge badge-success">启用</span>' : '<span class="badge badge-secondary">停用</span>') + '</td>' +
            '<td class="text-nowrap">' +
              '<button type="button" class="btn btn-sm btn-outline-primary ml-1" data-tag-edit="1" data-tagid="' + tag.tagid + '" data-name="' + escapeAttr(tag.name) + '" data-rank="' + tag.rank + '" data-style="' + escapeAttr(tag.style || '') + '" data-visible="' + tag.visible + '">编辑</button>' +
              '<form method="post" action="/admin/forums/tags/delete" class="d-inline">' +
                '<input type="hidden" name="_csrf" value="' + escapeAttr(data.csrfToken || '') + '">' +
                '<input type="hidden" name="fid" value="' + escapeAttr(fid) + '">' +
                '<input type="hidden" name="tagid" value="' + tag.tagid + '">' +
                '<button type="submit" class="btn btn-sm btn-outline-danger ml-1">删除</button>' +
              '</form>' +
            '</td>';
          tagList.appendChild(tr);
        });
        if (tagsEmpty) tagsEmpty.style.display = (data.tags || []).length === 0 ? '' : 'none';
      })
      .catch(function () {});
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function escapeAttr(s) { return escapeHtml(s); }

  /* ---------------- 版块图标（v1.0.19） ---------------- */
  var iconInput = document.getElementById('forum-icon');
  var iconPreview = document.getElementById('forum-icon-preview');
  var iconFile = document.getElementById('forum-icon-file');
  var iconHint = document.getElementById('forum-icon-hint');
  function setForumIcon(url) {
    if (iconInput) iconInput.value = url || '';
    if (iconPreview) iconPreview.src = url ? url : ${JSON.stringify(DEFAULT_FORUM_ICON)};
  }
  if (iconInput) {
    iconInput.addEventListener('input', function () {
      setForumIcon(iconInput.value.trim());
    });
  }
  if (iconFile) {
    iconFile.addEventListener('change', function () {
      var file = iconFile.files && iconFile.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { if (iconHint) iconHint.textContent = '图片不能超过 5MB'; return; }
      var data = new FormData();
      var csrfEl = forumForm ? forumForm.querySelector('input[name="_csrf"]') : null;
      data.append('_csrf', csrfEl ? csrfEl.value : '');
      data.append('kind', 'forum');
      data.append('file', file);
      if (iconHint) iconHint.textContent = '上传中…';
      fetch('/admin/upload/image', { method: 'POST', body: data, credentials: 'same-origin' })
        .then(function (res) { return res.json(); })
        .then(function (out) {
          if (!out || out.ok !== true) {
            if (iconHint) iconHint.textContent = (out && out.error) || '上传失败';
            return;
          }
          setForumIcon(out.url);
          if (iconHint) iconHint.textContent = '已上传，保存版块后生效';
        })
        .catch(function () { if (iconHint) iconHint.textContent = '上传失败，请重试'; })
        .finally(function () { iconFile.value = ''; });
    });
  }

  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var newBtn = t.closest('[data-forum-new]');
    if (newBtn) {
      event.preventDefault();
      resetForum();
      setOpen(true);
      return;
    }
    var editBtn = t.closest('[data-forum-edit]');
    if (editBtn) {
      event.preventDefault();
      fillForum(editBtn);
      setOpen(true);
      return;
    }
    var closeBtn = t.closest('[data-forum-close]');
    if (closeBtn) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    var iconUpload = t.closest('[data-forum-icon-upload]');
    if (iconUpload) {
      event.preventDefault();
      if (iconFile) iconFile.click();
      return;
    }
    var iconClear = t.closest('[data-forum-icon-clear]');
    if (iconClear) {
      event.preventDefault();
      setForumIcon('');
      if (iconFile) iconFile.value = '';
      if (iconHint) iconHint.textContent = '已清除，保存后使用默认图标';
      return;
    }
    var tagEdit = t.closest('[data-tag-edit]');
    if (tagEdit) {
      event.preventDefault();
      fillTagForm(tagEdit);
      return;
    }
    var tagNew = t.closest('[data-tag-new]');
    if (tagNew) {
      event.preventDefault();
      resetTagForm();
      var nameInput = document.getElementById('tag-name');
      if (nameInput) nameInput.focus();
      return;
    }
    var tagRemove = t.closest('[data-tag-remove]');
    if (tagRemove) {
      event.preventDefault();
      var idx = parseInt(tagRemove.getAttribute('data-tag-remove') || '', 10);
      if (!isNaN(idx) && idx >= 0) {
        pendingTags.splice(idx, 1);
        renderPendingTags();
      }
      return;
    }
    var pendingEdit = t.closest('[data-pending-edit]');
    if (pendingEdit) {
      event.preventDefault();
      var pi = parseInt(pendingEdit.getAttribute('data-pending-edit') || '', 10);
      if (!isNaN(pi) && pendingTags[pi]) {
        setValue('tag-id', '');
        setValue('tag-name', pendingTags[pi].name);
        setValue('tag-rank', String(pendingTags[pi].rank));
        setValue('tag-style', pendingTags[pi].style);
        setChecked('tag-visible', pendingTags[pi].visible);
        if (tagTitleEl) tagTitleEl.textContent = '编辑待保存标签（点保存更新）';
        pendingEditIndex = pi;
        var nm = document.getElementById('tag-name');
        if (nm) nm.focus();
      }
      return;
    }
    if (t === modal) setOpen(false);
  });
  if (modal.style.display === 'block') setOpen(true);
  if (tagForm) {
    tagForm.addEventListener('submit', function (event) {
      var fid = fidInput ? fidInput.value : '';
      if (fid) return;
      // 新版块还没有 fid：先把标签暂存到内存，等版块保存后一起提交
      event.preventDefault();
      var nameNode = document.getElementById('tag-name');
      var name = nameNode ? nameNode.value.trim() : '';
      if (name === '') { alert('标签名不能为空'); return; }
      if ([...name].length > 20) { alert('标签名最多 20 个字'); return; }
      var styleSel = document.getElementById('tag-style');
      var rankNode = document.getElementById('tag-rank');
      var visNode = document.getElementById('tag-visible');
      var item = {
        name: name,
        style: styleSel ? styleSel.value : '',
        rank: rankNode ? (parseInt(rankNode.value, 10) || 0) : 0,
        visible: visNode ? !!visNode.checked : true,
      };
      var editIdx = pendingEditIndex;
      if (editIdx !== null && pendingTags[editIdx]) {
        pendingTags[editIdx] = item;
        pendingEditIndex = null;
      } else {
        for (var i = 0; i < pendingTags.length; i++) {
          if (pendingTags[i].name === item.name) { alert('本版块已有同名标签「' + item.name + '」'); return; }
        }
        pendingTags.push(item);
      }
      renderPendingTags();
      resetTagForm();
    });
  }
  // 待保存标签实时序列化到隐藏字段，随版块表单一起提交（不依赖 enter / 提交事件先后顺序）
  function syncPendingField() {
    var node = document.getElementById('forum-tag-pending');
    if (!node) return;
    var fid = fidInput ? fidInput.value : '';
    node.value = fid === '' && pendingTags.length > 0 ? JSON.stringify(pendingTags) : '';
  }
  if (forumForm) {
    forumForm.addEventListener('submit', syncPendingField);
    forumForm.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && event.target && event.target.tagName === 'INPUT') syncPendingField();
    });
  }
})();
`;

export const ForumsPage: FC<ForumsPageProps> = (props) => {
  const editing = props.editing;
  const values: ForumFormValues =
    props.formValues ??
    (editing === undefined
      ? EMPTY_VALUES
      : {
          fid: String(editing.fid),
          name: editing.name,
          brief: editing.brief,
          announcement: editing.announcement ?? '',
          orderby: String(editing.orderby),
          visible: editing.visible === 1,
          icon: editing.icon ?? '',
        });

  const modalTitle = editing === undefined ? (values.fid === '' ? '新增版块' : `编辑版块 #${values.fid}`) : `编辑版块 #${editing.fid}`;
  const modalOpen = props.modalOpen;
  const tagValues: TagFormValues = props.tagFormValues ?? {
    tagid: '',
    name: '',
    rank: '0',
    style: '',
    visible: true,
  };
  const editingTags = props.editingTags ?? [];

  return (
    <AdminLayout
      title="版块管理"
      active="forums"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
      {...(props.notice === undefined ? {} : { notice: props.notice })}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      <div class="card">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>版块（{props.forums.length} 个）</span>
          <a class="btn btn-sm btn-primary" href="/admin/forums?new=1" data-forum-new="1">
            新增版块
          </a>
        </div>
        <div class="card-body p-0">
          <table class="table table-sm table-striped mb-0">
            <thead>
              <tr>
                <th style="width:56px">ID</th>
                <th style="width:64px">图标</th>
                <th>名称 / 简介</th>
                <th style="width:64px">排序</th>
                <th style="width:88px">主题/帖子</th>
                <th style="width:64px">标签</th>
                <th style="width:64px">显示</th>
                <th style="width:170px">操作</th>
              </tr>
            </thead>
            <tbody>
              {props.forums.map((forum) => (
                <tr>
                  <td>{forum.fid}</td>
                  <td>
                    <img
                      class="forum-icon-thumb"
                      src={forum.icon === '' ? DEFAULT_FORUM_ICON : forum.icon}
                      alt={forum.name}
                    />
                  </td>
                  <td>
                    <a href={`/f/${forum.fid}`} target="_blank" rel="noopener noreferrer">
                      {forum.name}
                    </a>
                    {forum.brief === '' ? null : <div class="small text-muted">{forum.brief}</div>}
                  </td>
                  <td>{forum.orderby}</td>
                  <td class="small text-muted">
                    {forum.threads}/{forum.posts}
                  </td>
                  <td class="small text-muted">{forum.tags}</td>
                  <td>
                    <span class={forum.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                      {forum.visible === 1 ? '显示' : '隐藏'}
                    </span>
                  </td>
                  <td class="text-nowrap">
                    <a
                      class="btn btn-sm btn-outline-primary"
                      href={`/admin/forums?edit=${forum.fid}`}
                      data-forum-edit="1"
                      data-fid={String(forum.fid)}
                      data-name={forum.name}
                      data-brief={forum.brief}
                      data-announcement={forum.announcement ?? ''}
                      data-orderby={String(forum.orderby)}
                      data-visible={forum.visible === 1 ? '1' : '0'}
                      data-icon={forum.icon ?? ''}
                    >
                      编辑
                    </a>
                    <form method="post" action="/admin/forums/delete" class="d-inline">
                      <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                      <input type="hidden" name="fid" value={String(forum.fid)} />
                      <button class="btn btn-sm btn-outline-danger ml-1" type="submit">
                        删除
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div
        class={`modal fade${modalOpen ? ' show' : ''}`}
        id="forum-modal"
        tabindex={-1}
        role="dialog"
        aria-labelledby="forum-modal-title"
        aria-hidden={modalOpen ? 'false' : 'true'}
        style={modalOpen ? 'display:block' : 'display:none'}
      >
        <div class="modal-dialog modal-lg" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="forum-modal-title">
                {modalTitle}
              </h5>
              <button type="button" class="close" data-forum-close="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              <form method="post" action="/admin/forums" autocomplete="off" id="forum-form">
                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                <input type="hidden" id="forum-fid" name="fid" value={values.fid} />

                <div class="form-group row">
                  <label class="col-md-2 col-form-label text-right" for="forum-name">
                    版块名称
                  </label>
                  <div class="col-md-9">
                    <input class="form-control" id="forum-name" name="name" value={values.name} maxlength={40} required />
                  </div>
                </div>

                <div class="form-group row">
                  <label class="col-md-2 col-form-label text-right" for="forum-icon">
                    版块图标
                  </label>
                  <div class="col-md-9">
                    <div class="d-flex align-items-center">
                      <img
                        id="forum-icon-preview"
                        class="forum-icon-preview mr-3"
                        src={values.icon === '' ? DEFAULT_FORUM_ICON : values.icon}
                        alt="版块图标预览"
                      />
                      <div class="forum-icon-field">
                        <input class="form-control form-control-sm" id="forum-icon" name="icon" value={values.icon} maxlength={300} placeholder="/media/forum/... 或 https:// 外链，留空用默认图标" />
                        <div class="d-flex align-items-center mt-2">
                          <input type="file" id="forum-icon-file" class="d-none" accept="image/png,image/jpeg,image/gif,image/webp" />
                          <button type="button" class="btn btn-sm btn-outline-primary" data-forum-icon-upload="1">
                            上传图标
                          </button>
                          <button type="button" class="btn btn-sm btn-outline-secondary ml-2" data-forum-icon-clear="1">
                            清除
                          </button>
                          <span class="small text-muted ml-2" id="forum-icon-hint">建议 1:1，如 128×128（展示 6rem）</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="form-group row">
                  <label class="col-md-2 col-form-label text-right" for="forum-brief">
                    版块简介
                  </label>
                  <div class="col-md-9">
                    <input class="form-control" id="forum-brief" name="brief" value={values.brief} maxlength={255} />
                    <small class="form-text text-muted">显示在版块页侧栏标题下方。</small>
                  </div>
                </div>

                <div class="form-group row">
                  <label class="col-md-2 col-form-label text-right" for="forum-announcement">
                    版块公告
                  </label>
                  <div class="col-md-9">
                    <textarea class="form-control" id="forum-announcement" name="announcement" rows={2} maxlength={2000}>
                      {values.announcement}
                    </textarea>
                    <small class="form-text text-muted">留空则不显示公告块。</small>
                  </div>
                </div>

                <div class="form-group row">
                  <label class="col-md-2 col-form-label text-right" for="forum-orderby">
                    排序
                  </label>
                  <div class="col-md-3">
                    <input class="form-control" id="forum-orderby" name="orderby" type="number" value={values.orderby} step={1} />
                  </div>
                  <div class="col-md-7">
                    <small class="form-text text-muted">数字小的排前面（旧站同规则）。</small>
                  </div>
                </div>

                <div class="form-group row mb-2">
                  <label class="col-md-2 col-form-label text-right">前台显示</label>
                  <div class="col-md-9">
                    <div class="form-check pt-2">
                      <input class="form-check-input" type="checkbox" id="forum-visible" name="visible" value="1" checked={values.visible} />
                      <label class="form-check-label" for="forum-visible">
                        在首页与导航中显示（取消后仅后台可见，主题仍可直链访问）
                      </label>
                    </div>
                  </div>
                </div>

                <input type="hidden" id="forum-tag-pending" name="pending_tags" value="" />
                <div class="text-right mb-3">
                  <button class="btn btn-primary" id="forum-submit" type="submit">
                    {editing === undefined ? '确定' : '保存修改'}
                  </button>
                </div>
              </form>

              <hr />
              <div id="forum-tags-box">
                <div class="d-flex justify-content-between align-items-center mb-2">
                  <h6 class="mb-0">本版块标签</h6>
                  <button type="button" class="btn btn-sm btn-outline-primary" data-tag-new="1">
                    新增标签
                  </button>
                </div>
                <p class="text-muted small mb-2">
                  标签按版块隔离，只在本版块内可选、可筛；其它版块看不到这些标签。
                  {editing === undefined && values.fid === '' ? ' 新增版块时先添加的标签，会在保存版块后一起归属到该版块。' : ''}
                </p>
                {props.tagError === undefined ? null : (
                  <div class="alert alert-danger py-2" role="alert">
                    {props.tagError}
                  </div>
                )}
                {/* v1.0.18：标签表放进自带滚动条（滑块）的区域，表头吸顶；
                    标签再多也只在框内滚动，不会把弹窗撑到视口外导致底部看不见。 */}
                <div class="forum-tags-scroll">
                  <table class="table table-sm table-bordered mb-2">
                    <thead>
                      <tr>
                        <th style="width:56px">ID</th>
                        <th>标签名</th>
                        <th style="width:64px">排序</th>
                        <th style="width:70px">状态</th>
                        <th style="width:150px">操作</th>
                      </tr>
                    </thead>
                    <tbody id="forum-tag-list">
                    {editingTags.map((tag) => (
                      <tr>
                        <td class="text-muted">{tag.tagid}</td>
                        <td>
                          <span class={tag.style === '' ? 'badge badge-light border' : `badge badge-${tag.style}`}>{tag.name}</span>
                        </td>
                        <td>{tag.rank}</td>
                        <td>
                          <span class={tag.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                            {tag.visible === 1 ? '启用' : '停用'}
                          </span>
                        </td>
                        <td class="text-nowrap">
                          <button
                            type="button"
                            class="btn btn-sm btn-outline-primary ml-1"
                            data-tag-edit="1"
                            data-tagid={String(tag.tagid)}
                            data-name={tag.name}
                            data-rank={String(tag.rank)}
                            data-style={tag.style}
                            data-visible={tag.visible === 1 ? '1' : '0'}
                          >
                            编辑
                          </button>
                          <form method="post" action="/admin/forums/tags/delete" class="d-inline">
                            <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                            <input type="hidden" name="fid" value={String(editing?.fid ?? '')} />
                            <input type="hidden" name="tagid" value={String(tag.tagid)} />
                            <button class="btn btn-sm btn-outline-danger ml-1" type="submit">
                              删除
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                </div>
                <p class="text-muted small" id="forum-tags-empty" style={editingTags.length === 0 ? '' : 'display:none'}>
                  这个版块还没有标签。
                </p>

                <form method="post" action="/admin/forums/tags" id="forum-tag-form" autocomplete="off">
                  <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                  <input type="hidden" id="forum-tag-fid" name="fid" value={String(editing?.fid ?? values.fid)} />
                  <input type="hidden" id="tag-id" name="tagid" value={tagValues.tagid} />
                  <div class="form-row align-items-end">
                    <div class="col-md-4">
                      <label class="small" for="tag-name" id="forum-tag-form-title">
                        {tagValues.tagid === '' ? '新增标签' : `编辑标签 #${tagValues.tagid}`}
                      </label>
                      <input class="form-control form-control-sm" id="tag-name" name="name" value={tagValues.name} maxlength={20} required />
                    </div>
                    <div class="col-md-3">
                      <label class="small" for="tag-style">
                        颜色
                      </label>
                      <select class="form-control form-control-sm" id="tag-style" name="style">
                        {TAG_STYLE_OPTIONS.map((opt) => (
                          <option value={opt.value} selected={opt.value === tagValues.style}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div class="col-md-2">
                      <label class="small" for="tag-rank">
                        排序
                      </label>
                      <input class="form-control form-control-sm" id="tag-rank" name="rank" type="number" value={tagValues.rank} step={1} />
                    </div>
                    <div class="col-md-2">
                      <div class="form-check mb-1">
                        <input class="form-check-input" type="checkbox" id="tag-visible" name="visible" value="1" checked={tagValues.visible} />
                        <label class="form-check-label small" for="tag-visible">
                          启用
                        </label>
                      </div>
                    </div>
                    <div class="col-md-1">
                      <button class="btn btn-sm btn-primary btn-block" type="submit">
                        保存
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
            <div class="modal-footer">
              <a class="btn btn-outline-secondary" href="/admin/forums" data-forum-close="1">
                关闭
              </a>
            </div>
          </div>
        </div>
      </div>
      <div
        class={`modal-backdrop fade${modalOpen ? ' show' : ''}`}
        id="forum-modal-backdrop"
        style={modalOpen ? 'display:block' : 'display:none'}
      />
      <script dangerouslySetInnerHTML={{ __html: FORUM_MODAL_SCRIPT }} />
    </AdminLayout>
  );
};
