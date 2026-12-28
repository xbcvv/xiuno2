/**
 * 附件相关的两个视图构件：
 * - `AttachList`：帖子正文下方的「上传的附件」列表（对应旧站 `post_file_list_html()`；
 *   图片类附件额外给缩略图，方便直接看预览）；
 * - `AttachUploader`：发帖/回帖/编辑页的附件上传控件（原生 file input + 进度列表，
 *   逻辑在 `public/js/attach.js`，提交时把 aid 列表塞进隐藏字段 `attach_aids`）。
 *
 * 注意：附件的 `name` 与 `url` 都由服务端清洗/生成（见 `src/attach.ts`），
 * 这里只做展示，不参与路径拼接。
 */

import type { FC } from 'hono/jsx';
import type { AttachView } from '../attach.js';

/** 旧站图标类名 → FontAwesome 4 类名 */
const TYPE_ICON: Readonly<Record<string, string>> = {
  image: 'icon-picture-o',
  archive: 'icon-file-archive-o',
  document: 'icon-file-text-o',
  media: 'icon-play-circle-o',
  other: 'icon-file-o',
};

/** 「上传的附件：」列表；无附件时返回 null（不占位） */
export const AttachList: FC<{ files: readonly AttachView[] }> = (props) => {
  if (props.files.length === 0) return null;
  const images = props.files.filter((file) => file.isImage);
  const others = props.files.filter((file) => !file.isImage);

  return (
    <div class="attach-block">
      {images.length === 0 ? null : (
        <div class="attach-images">
          {images.map((file) => (
            <a
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              class="attach-thumb"
              title={`${file.name}（${file.sizeText}）`}
            >
              <img src={file.url} alt={file.name} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {others.length === 0 ? null : (
        <fieldset class="fieldset attach-fieldset">
          <legend>上传的附件：</legend>
          <ul class="attachlist">
            {others.map((file) => (
              <li data-aid={file.aid}>
                <a href={file.downloadUrl} target="_blank" rel="noopener noreferrer">
                  <i class={`icon ${TYPE_ICON[file.type] ?? 'icon-file-o'}`} /> {file.name}
                </a>
                <span class="text-muted ml-2">{file.sizeText}</span>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </div>
  );
};

/**
 * 上传控件。
 *
 * `existing` 用于编辑页回显已挂在该帖下的附件（可在提交前删除？——不做删除，
 * 只展示，避免误删历史附件；删除入口留到后续任务）。
 */
export const AttachUploader: FC<{
  /** 单个附件上限说明（如「10 MB」） */
  maxSizeText: string;
  /** 允许的扩展名（用于 input accept 与提示） */
  allowExt: readonly string[];
  /** 编辑页：已存在的附件（只展示，不参与提交） */
  existing?: readonly AttachView[] | undefined;
}> = (props) => {
  const accept = props.allowExt
    .filter((ext) => ext !== '')
    .map((ext) => `.${ext}`)
    .join(',');

  return (
    <div class="attach-uploader" data-upload-url="/attach-create">
      {props.existing === undefined || props.existing.length === 0 ? null : (
        <div class="attach-existing small text-muted mb-2">
          本帖已有附件：
          {props.existing.map((file) => (
            <a class="ml-2" href={file.downloadUrl} target="_blank" rel="noopener noreferrer">
              {file.name}
            </a>
          ))}
        </div>
      )}
      <div class="d-flex align-items-center flex-wrap">
        <label class="btn btn-sm btn-outline-secondary mb-0 mr-2">
          <i class="icon icon-paperclip" /> 上传附件
          <input class="attach-file-input d-none" type="file" multiple accept={accept} />
        </label>
        <span class="text-muted small">
          单个附件不超过 {props.maxSizeText}
          {props.allowExt.length === 0 ? '' : `，支持 ${props.allowExt.join(' / ')}`}
        </span>
      </div>
      <ul class="attach-pending list-unstyled small mt-2 mb-0" />
      <input type="hidden" name="attach_aids" class="attach-aids" value="" />
    </div>
  );
};
