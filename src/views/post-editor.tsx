/**
 * 发帖 / 编辑页。
 *
 * 沿用旧站 xiuno 的 `.card` 表单结构；正文用 textarea 存 HTML 原文，
 * 展示仍统一经 renderMessage 渲染。`data-editor="1"` 交给 public/js/editor.js
 * 升级为可视化编辑器（工具栏 + contenteditable），提交前同步回 textarea。
 */

import type { FC } from 'hono/jsx';
import type { AttachView } from '../attach.js';
import type { ForumRow, LinkRow, TagRow } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type NavForum, type SiteInfo } from './layout.js';
import { AttachUploader } from './attach.js';

export type PostEditorMode = 'new-thread' | 'edit-thread' | 'edit-reply';

export interface PostEditorPageProps {
  user: LayoutUser;
  csrfToken: string;
  site: SiteInfo;
  highlight: HighlightStyle;
  headerLinks: readonly LinkRow[];
  navForums: readonly NavForum[];
  activeFid: number;
  mode: PostEditorMode;
  heading: string;
  action: string;
  cancelHref: string;
  subject?: string | undefined;
  message: string;
  forums?: readonly ForumRow[] | undefined;
  fid?: number | undefined;
  error?: string | undefined;
  /** 附件上限文案（如 10 MB） */
  attachMaxText: string;
  /** 允许上传的扩展名 */
  attachExt: readonly string[];
  /** 编辑页：该帖已有附件（只展示） */
  existingFiles?: readonly AttachView[] | undefined;
  /** 该版块可选的标签（按版块隔离；空数组则不显示标签选择区） */
  forumTags?: readonly TagRow[] | undefined;
  /** 已选中的标签 id（编辑回填） */
  selectedTagIds?: readonly number[] | undefined;
  /** 发帖页：版块 fid → 标签列表（切换版块时前端刷新标签；不传则该功能不启用） */
  tagsByForum?: Record<string, ReadonlyArray<{ tagid: number; name: string; style?: string }>> | undefined;
}

export const PostEditorPage: FC<PostEditorPageProps> = (props) => {
  const isNew = props.mode === 'new-thread';
  return (
    <Layout
      title={props.heading}
      headerLinks={props.headerLinks}
      navForums={props.navForums}
      activeFid={props.activeFid}
      site={props.site}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
      scripts={['/static/js/codeblock.js', '/static/js/editor.js', '/static/js/attach.js']}
    >
      <div class="row">
        <div class="col-lg-9 main">
          <div class="card">
            <div class="card-body">
              <div class="card-title">
                <h4 class="mb-0">{props.heading}</h4>
              </div>
              {props.error === undefined ? null : (
                <div class="alert alert-danger" role="alert">
                  {props.error}
                </div>
              )}
              <form method="post" action={props.action}>
                <input type="hidden" name="_csrf" value={props.csrfToken} />

                {isNew && props.forums !== undefined ? (
                  <div class="form-group">
                    <label for="fid">版块</label>
                    <select class="form-control" id="fid" name="fid" required>
                      {props.forums.map((forum) => (
                        <option value={forum.fid} selected={forum.fid === props.fid}>
                          {forum.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {props.mode === 'edit-reply' ? null : (
                  <div class="form-group">
                    <label for="subject">标题</label>
                    <input
                      type="text"
                      class="form-control"
                      id="subject"
                      name="subject"
                      maxlength={120}
                      required
                      value={props.subject ?? ''}
                    />
                  </div>
                )}

                <div class="form-group">
                  <label for="post-message">正文</label>
                  <textarea
                    class="form-control"
                    id="post-message"
                    name="message"
                    rows={12}
                    required
                    data-editor="1"
                  >
                    {props.message}
                  </textarea>
                  <small class="form-text text-muted">
                    上方工具栏可视化编辑；也支持直接粘贴 HTML 片段，提交后按站点白名单渲染。
                  </small>
                </div>

                {props.forumTags !== undefined && props.forumTags.length > 0 ? (
                  <div class="form-group" id="tag-select-group">
                    <label class="d-block">标签（可选，同一版块最多 4 个）</label>
                    <input type="hidden" name="tagids" id="tagids-input" value={(props.selectedTagIds ?? []).join(',')} />
                    <div id="tag-select-box" class="d-flex flex-wrap">
                      {props.forumTags.map((tag) => {
                        const checked = (props.selectedTagIds ?? []).includes(tag.tagid);
                        return (
                          <label class="tag-check mr-3 mb-1">
                            <input
                              type="checkbox"
                              class="tag-checkbox"
                              value={String(tag.tagid)}
                              checked={checked}
                            />{' '}
                            <span class={tag.style === undefined || tag.style === '' ? 'badge badge-light border' : `badge badge-${tag.style}`}>
                              {tag.name}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <small class="form-text text-muted">标签按版块隔离，不同版块的标签互不相通。</small>
                  </div>
                ) : null}

                <div class="form-group">
                  <AttachUploader
                    maxSizeText={props.attachMaxText}
                    allowExt={props.attachExt}
                    existing={props.existingFiles}
                  />
                </div>

                <div class="d-flex">
                  <button type="submit" class="btn btn-primary mr-2">
                    提交
                  </button>
                  <a class="btn btn-secondary" href={props.cancelHref}>
                    取消
                  </a>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){
    var data = ${JSON.stringify(props.tagsByForum ?? {}).replace(/</g, '\\u003c')};
    var fidSelect = document.getElementById('fid');
    var box = document.getElementById('tag-select-box');
    var group = document.getElementById('tag-select-group');
    var hidden = document.getElementById('tagids-input');
    function badgeClass(style){ return style ? 'badge badge-' + style : 'badge badge-light border'; }
    function syncHidden(){
      if(!hidden) return;
      var checked = box ? box.querySelectorAll('.tag-checkbox:checked') : [];
      hidden.value = Array.prototype.map.call(checked, function(c){ return c.value; }).join(',');
    }
    function render(forumId){
      if(!box) return;
      var tags = data[String(forumId)] || [];
      if(group) group.style.display = tags.length ? '' : 'none';
      box.innerHTML = '';
      tags.forEach(function(t){
        var label = document.createElement('label'); label.className = 'tag-check mr-3 mb-1';
        var input = document.createElement('input'); input.type = 'checkbox'; input.className = 'tag-checkbox'; input.value = String(t.tagid);
        var span = document.createElement('span'); span.className = badgeClass(t.style); span.textContent = t.name;
        label.appendChild(input); label.appendChild(document.createTextNode(' ')); label.appendChild(span);
        box.appendChild(label);
      });
      syncHidden();
    }
    if(fidSelect) fidSelect.addEventListener('change', function(){ render(fidSelect.value); });
    document.addEventListener('change', function(e){
      var t = e.target;
      if(t && t.classList && t.classList.contains('tag-checkbox') && t.checked){
        if(box && box.querySelectorAll('.tag-checkbox:checked').length > 4){ t.checked = false; alert('最多选择 4 个标签'); }
      }
      syncHidden();
    });
    var form = box ? box.closest('form') : null;
    if(form) form.addEventListener('submit', syncHidden);
    syncHidden();
  })();`,
        }}
      />
    </Layout>
  );
};
