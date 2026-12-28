/**
 * 设置中心表单页 —— 按 xiuno 原版后台「选项卡 + form-group 行」布局。
 *
 * 每个分组是一张独立卡片，通过顶部 `btn-group` 切换（`?tab=<group>`），
 * 一屏只显示当前分组，避免旧版整页几十个字段堆成两列的拥挤布局。
 *
 * 敏感项（PR-005）：`type=password`、`value` 为空、placeholder 只显示掩码或「未设置」。
 */

import type { FC } from 'hono/jsx';
import type { SettingDef, SettingGroup, SettingView } from '../../settings.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminLayout } from './layout.js';

export interface SettingsPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  groups: ReadonlyArray<{ group: SettingGroup; defs: readonly SettingDef[] }>;
  /** key → 当前视图（敏感项只有 set/masked） */
  values: ReadonlyMap<string, SettingView>;
  /** 当前选中的分组 id */
  activeTab: string;
  notice?: string | undefined;
  error?: string | undefined;
}

const FieldLabel: FC<{ def: SettingDef; view: SettingView | undefined }> = (props) => (
  <label class="col-md-2 col-form-label text-right" for={`f-${props.def.key}`}>
    {props.def.label}
    {props.def.sensitive === true ? (
      <span class={props.view?.set === true ? 'badge badge-success ml-1' : 'badge badge-secondary ml-1'}>
        {props.view?.set === true ? '已设置' : '未设置'}
      </span>
    ) : null}
  </label>
);

const Field: FC<{ def: SettingDef; view: SettingView | undefined }> = (props) => {
  const { def } = props;
  const view = props.view;
  const value = view?.value ?? def.default;
  const id = `f-${def.key}`;
  const hint = def.hint === undefined ? null : <small class="form-text text-muted">{def.hint}</small>;

  if (def.sensitive === true) {
    const placeholder = view?.set === true ? `已设置：${view.masked}（留空表示不修改）` : '未设置，留空表示保持为空';
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-6">
          <input
            id={id}
            type="password"
            class="form-control"
            name={def.key}
            value=""
            placeholder={placeholder}
            autocomplete="off"
            spellcheck={false}
          />
        </div>
      </div>
    );
  }

  if (def.type === 'boolean') {
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-10">
          <div class="form-check form-check-inline">
            <input class="form-check-input" type="radio" id={`${id}-1`} name={def.key} value="1" checked={value === '1'} />
            <label class="form-check-label" for={`${id}-1`}>
              是
            </label>
          </div>
          <div class="form-check form-check-inline">
            <input class="form-check-input" type="radio" id={`${id}-0`} name={def.key} value="0" checked={value !== '1'} />
            <label class="form-check-label" for={`${id}-0`}>
              否
            </label>
          </div>
          {hint}
        </div>
      </div>
    );
  }

  if (def.type === 'textarea' || def.type === 'json') {
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-10">
          <textarea id={id} class="form-control" name={def.key} rows={def.type === 'json' ? 4 : 3} spellcheck={false}>
            {value}
          </textarea>
          {hint}
        </div>
      </div>
    );
  }

  if (def.type === 'select') {
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-4">
          <select id={id} class="form-control" name={def.key}>
            {(def.options ?? []).map((option) => (
              <option value={option.value} selected={option.value === value}>
                {option.label}
              </option>
            ))}
          </select>
          {hint}
        </div>
      </div>
    );
  }

  if (def.type === 'number') {
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-4">
          <input id={id} type="number" class="form-control" name={def.key} value={value} min={0} step={1} />
          {hint}
        </div>
      </div>
    );
  }

  /* 站点介绍图片（v1.0.17）：支持直接上传，也兼容手填站内路径 / 外链 */
  if (def.key === 'site.image') {
    return (
      <div class="form-group row">
        <FieldLabel def={def} view={view} />
        <div class="col-md-6">
          <div class="input-group">
            <input
              id={id}
              type="text"
              class="form-control"
              name={def.key}
              value={value}
              autocomplete="off"
              placeholder="/media/… 或 https://…"
            />
            <div class="input-group-append">
              <button class="btn btn-outline-secondary" type="button" id="site-image-upload-btn">
                上传图片
              </button>
            </div>
          </div>
          <input type="file" id="site-image-file" accept="image/png,image/jpeg,image/gif,image/webp" style="display:none" />
          {hint}
          <div class="mt-2">
            <img
              id="site-image-preview"
              src={value}
              alt="站点图片预览"
              style={value === '' ? 'display:none;max-width:100%;max-height:160px' : 'display:block;max-width:100%;max-height:160px'}
            />
          </div>
          <small class="form-text text-muted" id="site-image-upload-tip">
            支持 PNG / JPG / GIF / WebP，单文件 ≤5MB；上传成功后点下方「确定」保存。
          </small>
        </div>
      </div>
    );
  }

  return (
    <div class="form-group row">
      <FieldLabel def={def} view={view} />
      <div class="col-md-6">
        <input id={id} type="text" class="form-control" name={def.key} value={value} autocomplete="off" placeholder={def.hint ?? ''} />
        {hint}
      </div>
    </div>
  );
};

/** 站点介绍图片上传脚本（v1.0.17）：选中文件 → POST /admin/upload/image (kind=site) → 回填输入框与预览 */
const SETTINGS_IMAGE_SCRIPT = `
(function () {
  var file = document.getElementById('site-image-file');
  var btn = document.getElementById('site-image-upload-btn');
  var input = document.getElementById('f-site.image');
  var preview = document.getElementById('site-image-preview');
  var tip = document.getElementById('site-image-upload-tip');
  if (!file || !btn || !input) return;
  function csrfToken() {
    var el = document.querySelector('input[name="_csrf"]');
    return el ? el.value : '';
  }
  btn.addEventListener('click', function () { file.click(); });
  file.addEventListener('change', function () {
    var picked = file.files && file.files[0];
    if (!picked) return;
    var form = new FormData();
    form.append('_csrf', csrfToken());
    form.append('kind', 'site');
    form.append('file', picked);
    btn.disabled = true;
    btn.textContent = '上传中…';
    fetch('/admin/upload/image', { method: 'POST', body: form, credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.ok === true) {
          input.value = data.url;
          if (preview) { preview.src = data.url; preview.style.display = 'block'; }
          if (tip) tip.textContent = '上传成功：' + data.url + '（点下方「确定」保存）';
        } else if (tip) {
          tip.textContent = (data && data.error) || '上传失败，请重试';
        }
      })
      .catch(function () { if (tip) tip.textContent = '上传失败，请重试'; })
      .finally(function () { btn.disabled = false; btn.textContent = '上传图片'; file.value = ''; });
  });
})();
`;

export const SettingsPage: FC<SettingsPageProps> = (props) => {
  const current = props.groups.find((entry) => entry.group.id === props.activeTab) ?? props.groups[0];
  return (
    <AdminLayout
      title="设置中心"
      active="settings"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
      {...(props.notice === undefined ? {} : { notice: props.notice })}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      <div class="d-flex justify-content-between align-items-start mb-2">
        <div class="btn-group flex-wrap admin-tabs" role="group" aria-label="设置分组">
          {props.groups.map((entry) => (
            <a
              class={`btn btn-sm ${entry.group.id === current?.group.id ? 'btn-primary active' : 'btn-outline-secondary'}`}
              href={`/admin/settings?tab=${entry.group.id}`}
            >
              {entry.group.label}
            </a>
          ))}
        </div>
        <a class="btn btn-sm btn-outline-secondary" href="/admin/accounts">
          账号设置
        </a>
      </div>

      {current === undefined ? null : (
        <div class="card">
          <div class="card-header">{current.group.label}</div>
          <div class="card-body">
            <form method="post" action="/admin/settings" autocomplete="off">
              <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
              <input type="hidden" name="tab" value={current.group.id} />
              {current.defs.map((def) => (
                <Field def={def} view={props.values.get(def.key)} />
              ))}
              <div class="form-group row mb-0">
                <label class="col-md-2 col-form-label"></label>
                <div class="col-md-3">
                  <button type="submit" class="btn btn-primary btn-block">
                    确定
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      <p class="text-muted small">敏感项留空表示保持原值不变；填写新值后保存才会覆盖。</p>
      {current?.group.id === 'site' ? <script dangerouslySetInnerHTML={{ __html: SETTINGS_IMAGE_SCRIPT }} /> : null}
    </AdminLayout>
  );
};
