import type { FC } from 'hono/jsx';
import { assetUrl } from './asset-version.js';
import { DIGEST_MAX, HLIGHT_PRESETS, TOP_VALUES } from '../admin/thread-mods.js';

/** 版主工具栏脚本：全选 / 未勾选提示 / 删除二次确认 / 「管理」弹窗（v1.0.24） */
export const MOD_SCRIPT = assetUrl('/static/js/thread-mod.js');

/** 前台危险操作确认脚本（删除主题 / 删除回复） */
export const POST_ACTIONS_SCRIPT = assetUrl('/static/js/post-actions.js');

/**
 * 前台管理员工具栏（v1.0.23 / v1.0.24）。
 *
 * 对应旧站 `view/htm/thread_list_mod.inc.htm`：一条表单包住列表勾选框
 * （`name="tids"` 多值）。工具栏本身只保留高频、单值操作：
 * - `/moderator/close`：关闭 / 打开回复（下拉）
 * - `/moderator/move`：移动到其它版块（下拉）
 * - `/moderator/delete`：批量删除（二次确认）
 *
 * 精华 / 置顶 / 标题颜色 / 加粗这类「一条主题要同时改好几个字段」的操作，
 * v1.0.24 起统一收进「管理」弹窗（`/moderator/manage`）：勾选 1 条点「管理」
 * 批量应用，或点列表行上的「管理」按钮带出该条当前值。
 *
 * 只有管理员渲染（`canMod`）。普通用户看不到这块，也不会有勾选框。
 */

/** 精华档位：0 = 取消，1–3 对应旧站 `threads.digest` 三档配色 */
export const DIGEST_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 0, label: '取消精华' },
  { value: 1, label: '一级精华' },
  { value: 2, label: '二级精华' },
  { value: 3, label: '三级精华' },
];

/** 置顶档位：0 = 取消，1 = 版块置顶，3 = 全局置顶（与 `views/utils.ts` 的 topTitle 口径一致） */
export const TOP_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 0, label: '取消置顶' },
  { value: 1, label: '版块置顶' },
  { value: 3, label: '全局置顶' },
];

/** 关闭档位 */
export const CLOSE_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 1, label: '关闭回复' },
  { value: 0, label: '打开回复' },
];

/** 弹窗里「不修改」的空值文案（批量时留空即保持原值） */
const UNCHANGED = '不修改';
/** 弹窗默认色（与旧站 huux_hlight 默认红一致） */
const DEFAULT_HLIGHT = '#FF0000';

export interface ModForumOption {
  readonly fid: number;
  readonly name: string;
}

export interface ModDialogInitial {
  /** 主题 id（从列表行「管理」按钮打开时带出） */
  readonly tid?: number | undefined;
  readonly subject?: string | undefined;
  readonly digest?: number | undefined;
  readonly top?: number | undefined;
  readonly hlight?: string | undefined;
  readonly bold?: boolean | undefined;
}

/**
 * 列表页「管理」弹窗（v1.0.24）。
 *
 * 一条表单提交到 `/moderator/manage`，勾选的 `tids` 与弹窗字段同名：
 * 弹窗字段一律「留空 = 不修改」，便于同时处理多条时只改想改的那一项。
 * 从单行「管理」按钮打开时由脚本带出该行当前值（`data-*`），此时是完整覆盖写。
 */
export const ModDialog: FC<{
  csrfToken?: string | undefined;
  referer: string;
  fid?: number | undefined;
  initial?: ModDialogInitial | undefined;
}> = (props) => {
  const initial = props.initial ?? {};
  const color = initial.hlight !== undefined && initial.hlight !== '' ? initial.hlight : DEFAULT_HLIGHT;
  return (
    <div
      class="modal fade"
      id="thread-mod-modal"
      tabindex={-1}
      role="dialog"
      aria-labelledby="thread-mod-modal-title"
      aria-hidden="true"
      style="display:none"
      data-mod-dialog
      data-referer={props.referer}
    >
      <div class="modal-dialog modal-lg" role="document">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title" id="thread-mod-modal-title">
              管理主题
            </h5>
            <button type="button" class="close" data-mod-close aria-label="关闭">
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
          <div class="modal-body">
            <p class="text-muted small mb-2">
              正在操作 <b id="thread-mod-target">—</b> 条主题。
              <span class="d-block">
                从列表行「管理」打开时字段带出该条当前值，保存即整体覆盖；勾选多条点工具栏「管理」时，留空 / 不修改的项保持原值。
              </span>
            </p>
            <form method="post" action="/moderator/manage" id="thread-mod-manage-form" data-mod-manage-form>
              <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
              <input type="hidden" name="referer" value={props.referer} />
              {props.fid === undefined ? null : <input type="hidden" name="fid" value={String(props.fid)} />}
              <input type="hidden" name="tid" id="thread-mod-tid" value="" />
              <div id="thread-mod-tids"></div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="thread-mod-digest" class="mb-1">
                    精华等级
                  </label>
                  <select class="custom-select custom-select-sm" id="thread-mod-digest" name="digest">
                    <option value="">{UNCHANGED}</option>
                    {DIGEST_OPTIONS.map((option) => (
                      <option value={String(option.value)} selected={initial.digest === option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div class="form-group col-md-6">
                  <label for="thread-mod-top" class="mb-1">
                    置顶
                  </label>
                  <select class="custom-select custom-select-sm" id="thread-mod-top" name="top">
                    <option value="">{UNCHANGED}</option>
                    {TOP_OPTIONS.map((option) => (
                      <option value={String(option.value)} selected={initial.top === option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label for="thread-mod-hlight" class="mb-1">
                  标题颜色
                </label>
                <div class="input-group input-group-sm">
                  <input
                    class="form-control"
                    id="thread-mod-hlight"
                    name="hlight"
                    placeholder="#FF0000 或留空"
                    maxlength={7}
                    value={initial.hlight ?? ''}
                  />
                  <input
                    class="form-control"
                    type="color"
                    id="thread-mod-hlight-color"
                    value={color}
                    style="max-width:56px"
                    aria-label="取色器"
                  />
                  <div class="input-group-append">
                    <button class="btn btn-outline-secondary" type="button" data-mod-clear-color>
                      清除
                    </button>
                  </div>
                </div>
                <div class="mt-1">
                  {HLIGHT_PRESETS.map((option) => (
                    <button
                      type="button"
                      class="btn btn-sm btn-outline-secondary mr-1 mb-1"
                      data-mod-color={option.color}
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
              </div>
              <div class="form-group mb-0">
                <label for="thread-mod-bold" class="mb-1 d-block">
                  标题加粗
                </label>
                <select class="custom-select custom-select-sm" id="thread-mod-bold" name="hlight_bold">
                  <option value="">{UNCHANGED}</option>
                  <option value="1" selected={initial.bold === true}>
                    加粗
                  </option>
                  <option value="0" selected={initial.bold === false}>
                    不加粗
                  </option>
                </select>
              </div>
            </form>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-mod-close>
              取消
            </button>
            <button type="submit" class="btn btn-primary" form="thread-mod-manage-form">
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
  // 注意：弹窗遮罩由脚本动态插入（`document.body.appendChild`），不在这里渲染固定 backdrop，
  // 避免一个页面上多个列表（首页 / 版块页）同时挂载时出现重复遮罩。
};

export const ThreadModBar: FC<{
  csrfToken?: string | undefined;
  notice?: string | undefined;
  /** 当前版块 id（版块页传，`referer` 缺失时用于回跳；首页不传） */
  fid?: number | undefined;
  /** 回跳路径：`/`（首页）或 `/f/<fid>`（版块页） */
  referer: string;
  /** 可移动到的版块列表；缺省不渲染「移动」 */
  forums?: readonly ModForumOption[] | undefined;
}> = (props) => {
  const forums = props.forums ?? [];

  return (
    <form
      method="post"
      action="/moderator/close"
      id="thread-mod-form"
      class="thread-mod-bar d-flex flex-wrap align-items-center"
      data-thread-mod-form
      data-fid={props.fid === undefined ? undefined : String(props.fid)}
    >
      <input type="hidden" name="_csrf" value={props.csrfToken ?? ''} />
      <input type="hidden" name="referer" value={props.referer} />
      {props.fid === undefined ? null : <input type="hidden" name="fid" value={String(props.fid)} />}
      <div class="custom-control custom-checkbox mr-3">
        <input type="checkbox" class="custom-control-input thread-mod-check-all" id="thread-mod-all" data-mod-check-all />
        <label class="custom-control-label" for="thread-mod-all">
          全选
        </label>
      </div>
      <button
        type="button"
        class="btn btn-sm btn-primary mr-2 mb-1"
        data-mod-open
        title="精华 / 置顶 / 标题颜色 / 加粗，一次设置勾选的主题"
      >
        管理
      </button>
      <div class="input-group input-group-sm mr-2 mb-1" style="width: 13rem;">
        <select class="custom-select" name="closed" id="thread-mod-closed">
          {CLOSE_OPTIONS.map((option) => (
            <option value={String(option.value)}>{option.label}</option>
          ))}
        </select>
        <div class="input-group-append">
          <button type="submit" class="btn btn-outline-secondary" name="op" value="closed" formaction="/moderator/close">
            回复
          </button>
        </div>
      </div>
      {forums.length === 0 ? null : (
        <div class="input-group input-group-sm mr-2 mb-1" style="width: 15rem;">
          <select class="custom-select" name="newfid" id="thread-mod-move">
            {forums.map((forum) => (
              <option value={String(forum.fid)}>{forum.name === '' ? `版块 ${forum.fid}` : forum.name}</option>
            ))}
          </select>
          <div class="input-group-append">
            <button type="submit" class="btn btn-outline-secondary" name="op" value="move" formaction="/moderator/move">
              移动
            </button>
          </div>
        </div>
      )}
      <button
        type="submit"
        class="btn btn-sm btn-outline-danger mb-1"
        formaction="/moderator/delete"
        name="op"
        value="delete"
        data-confirm="确定删除选中的 {n} 条主题？主题下全部回复与附件会一并删除，且无法恢复。"
      >
        删除选中
      </button>
      {props.notice === undefined || props.notice === '' ? null : (
        <span class="text-success ml-2 mb-1" role="status">
          {props.notice}
        </span>
      )}
    </form>
  );
};

/** 列表行上的单条「管理」按钮（带出该行当前值，打开同一个弹窗） */
export const ThreadModManageButton: FC<{
  tid: number;
  subject: string;
  digest: number;
  top: number;
  hlight: string;
  bold: boolean;
  /** `link`（列表标题旁的小字）或 `button`（帖子页首帖工具栏） */
  variant?: 'link' | 'button' | undefined;
}> = (props) => (
  <button
    type="button"
    class={
      props.variant === 'button'
        ? 'btn btn-sm btn-outline-primary ml-2 thread-mod-manage'
        : 'btn btn-link btn-xs text-primary p-0 ml-2 align-baseline thread-mod-manage'
    }
    data-mod-open
    data-tid={String(props.tid)}
    data-subject={props.subject}
    data-digest={String(props.digest)}
    data-top={String(props.top)}
    data-hlight={props.hlight}
    data-bold={props.bold ? '1' : '0'}
    title="精华 / 置顶 / 标题颜色 / 加粗"
  >
    管理
  </button>
);

/** 供测试断言的常量：精华 / 置顶取值必须与后端白名单一致 */
export const MOD_OPTION_VALUES = {
  digestMax: DIGEST_MAX,
  tops: TOP_VALUES,
} as const;
