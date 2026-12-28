/**
 * 后台「轮播图」页（v1.0.14：轮播图 + 站点横幅统一管理）。
 *
 * 页面结构：
 * 1. **首页轮播图**：卡片 + 表格 + 弹窗式新建/编辑（与链接管理同交互）；
 * 2. **站点横幅**：首页顶部横幅 + 每个版块顶部横幅（同一张表 `banners`）。
 *
 * 用户明确要求：
 * - 版块顶部横幅从「版块管理」移到这页管理（`kind='forum'`）；
 * - 新建/编辑像链接管理一样用弹窗，不在页面下方堆表单；
 * - 没配图 / 全部隐藏时前台完全不输出（不留空白框）；
 * - 图片地址支持填写 https:// 等外链。
 *
 * 图片上传：本页提供统一上传按钮（`POST /admin/upload/image`），上传成功后回填到当前弹窗的
 * 「图片地址」输入框；也允许直接在输入框粘贴外链（https://…）。
 */

import type { FC } from 'hono/jsx';
import type { CarouselRow } from '../../carousel.js';
import type { BannerRow } from '../../banner.js';
import type { ForumAdminRow } from '../../admin/forums.js';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { AdminLayout } from './layout.js';

export interface CarouselFormValues {
  readonly id: string;
  readonly title: string;
  readonly image: string;
  readonly url: string;
  readonly sort: string;
  readonly visible: boolean;
}

export interface BannerFormValues {
  readonly id: string;
  readonly kind: string;
  readonly fid: string;
  readonly title: string;
  readonly image: string;
  readonly url: string;
  readonly height: string;
  readonly sort: string;
  readonly visible: boolean;
}

export interface CarouselsPageProps {
  csrfToken: string;
  username: string;
  avatarUrl?: string | undefined;
  items: readonly CarouselRow[];
  forums: readonly ForumAdminRow[];
  /** 首页顶部横幅（kind='home'） */
  homeBanners: readonly BannerRow[];
  /** 版块顶部横幅：fid → 横幅行列表（kind='forum'） */
  forumBanners: ReadonlyMap<number, BannerRow[]>;
  /** 轮播图弹窗是否打开 */
  carouselModalOpen: boolean;
  /** 轮播自动切换间隔（秒）：读设置项 carousel.interval，未设置时为默认 5 */
  carouselInterval?: number | undefined;
  editing?: CarouselRow | undefined;
  /** 轮播图校验失败回填 */
  formValues?: CarouselFormValues | undefined;
  /** 横幅弹窗默认打开的 kind（'home' | 'forum'）；未指定且无 bannerEditing 时不打开 */
  bannerOpen?: string | undefined;
  /** 正在编辑的横幅 */
  bannerEditing?: BannerRow | undefined;
  /** 横幅校验失败回填 */
  bannerFormValues?: BannerFormValues | undefined;
  notice?: string | undefined;
  error?: string | undefined;
}

const EMPTY_CAROUSEL: CarouselFormValues = { id: '', title: '', image: '', url: '', sort: '0', visible: true };
const EMPTY_BANNER: BannerFormValues = { id: '', kind: 'home', fid: '0', title: '', image: '', url: '', height: '0', sort: '0', visible: true };

const CAROUSEL_BANNER_SCRIPT = `
(function () {
  function qs(id) { return document.getElementById(id); }
  function setValue(id, v) { var el = qs(id); if (el) el.value = v; }
  function setText(id, v) { var el = qs(id); if (el) el.textContent = v; }
  function forumNameOf(fid) {
    var box = qs('banner-forum-names');
    if (box) {
      var spans = box.querySelectorAll('[data-fid]');
      for (var i = 0; i < spans.length; i++) {
        if (spans[i].getAttribute('data-fid') === String(fid)) return spans[i].getAttribute('data-name') || ('版块 ' + fid);
      }
    }
    return '版块 ' + fid;
  }
  function setChecked(id, v) { var el = qs(id); if (el) el.checked = v; }
  function openModal(modal, backdrop, open) {
    if (!modal) return;
    modal.style.display = open ? 'block' : 'none';
    modal.classList.toggle('show', open);
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (backdrop) { backdrop.style.display = open ? 'block' : 'none'; backdrop.classList.toggle('show', open); }
    /* v1.0.18：补 Bootstrap 4 的 body 锁滚类，弹窗超高时才能在弹窗体内滚动 */
    document.body.classList.toggle('modal-open', open);
  }

  /* ---------------- 轮播图弹窗 ---------------- */
  var cModal = qs('carousel-modal');
  var cBackdrop = qs('carousel-modal-backdrop');
  var cTitle = qs('carousel-modal-title');
  var cSubmit = qs('carousel-submit');
  function resetCarousel() {
    setValue('carousel-id', ''); setValue('carousel-title', ''); setValue('carousel-image', '');
    setValue('carousel-url', ''); setValue('carousel-sort', '0'); setChecked('carousel-visible', true);
    if (cTitle) cTitle.textContent = '新增轮播图';
    if (cSubmit) cSubmit.textContent = '确定';
  }
  function fillCarousel(el) {
    var d = el.dataset;
    setValue('carousel-id', d.id || ''); setValue('carousel-title', d.title || '');
    setValue('carousel-image', d.image || ''); setValue('carousel-url', d.url || '');
    setValue('carousel-sort', d.sort || '0'); setChecked('carousel-visible', d.visible === '1');
    if (cTitle) cTitle.textContent = '编辑轮播图 #' + (d.id || '');
    if (cSubmit) cSubmit.textContent = '保存修改';
  }

  /* ---------------- 横幅弹窗 ---------------- */
  var bModal = qs('banner-modal');
  var bBackdrop = qs('banner-modal-backdrop');
  var bTitle = qs('banner-modal-title');
  var bSubmit = qs('banner-submit');
  var bFidWrap = qs('banner-fid-wrap');
  function syncBannerKind() {
    var kindEl = qs('banner-kind');
    var kind = kindEl ? kindEl.value : 'home';
    if (bFidWrap) bFidWrap.style.display = kind === 'forum' ? '' : 'none';
  }
  /* 横幅新增入口已按位置归类：弹窗里不再选「位置」，kind/fid 由点开的卡片/行决定 */
  function resetBanner(kind, fid) {
    setValue('banner-id', ''); setValue('banner-kind', kind || 'home');
    setValue('banner-fid', fid || '0'); setValue('banner-title', '');
    setValue('banner-image', ''); setValue('banner-url', '');
    setValue('banner-height', '0'); setValue('banner-sort', '0'); setChecked('banner-visible', true);
    if (bTitle) bTitle.textContent = (kind === 'forum' ? '新增版块横幅' : '新增首页横幅');
    if (bSubmit) bSubmit.textContent = '确定';
    setText('banner-location', kind === 'forum' ? '版块顶部 · ' + forumNameOf(fid || '0') : '首页顶部');
    syncBannerKind();
  }
  function fillBanner(el) {
    var d = el.dataset;
    setValue('banner-id', d.id || ''); setValue('banner-kind', d.kind || 'home');
    setValue('banner-fid', d.fid || '0'); setValue('banner-title', d.title || '');
    setValue('banner-image', d.image || ''); setValue('banner-url', d.url || '');
    setValue('banner-height', d.height || '0'); setValue('banner-sort', d.sort || '0');
    setChecked('banner-visible', d.visible === '1');
    if (bTitle) bTitle.textContent = '编辑横幅 #' + (d.id || '');
    if (bSubmit) bSubmit.textContent = '保存修改';
    setText('banner-location', d.kind === 'forum' ? '版块顶部 · ' + forumNameOf(d.fid || '0') : '首页顶部');
    syncBannerKind();
  }

  /* 图片上传：当前正在编辑的弹窗决定回填到哪个输入框 */
  var currentForm = 'carousel';
  function doUpload(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var targetId = currentForm === 'banner' ? 'banner-image' : 'carousel-image';
    var form = new FormData();
    form.append('_csrf', (qs(currentForm === 'banner' ? 'banner-csrf' : 'carousel-csrf') || {}).value || '');
    form.append('kind', currentForm === 'banner' ? 'banner' : 'carousel');
    form.append('file', file);
    var tip = qs(currentForm === 'banner' ? 'banner-upload-tip' : 'carousel-upload-tip');
    if (tip) tip.textContent = '上传中…';
    fetch('/admin/upload/image', { method: 'POST', body: form, credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.ok === true) {
          setValue(targetId, data.url);
          if (tip) tip.textContent = '上传成功：' + data.url;
        } else if (tip) { tip.textContent = (data && data.error) || '上传失败'; }
      })
      .catch(function () { if (tip) tip.textContent = '上传失败，请重试'; });
  }

  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-carousel-new]')) { event.preventDefault(); resetCarousel(); currentForm = 'carousel'; openModal(cModal, cBackdrop, true); return; }
    var ce = t.closest('[data-carousel-edit]'); if (ce) { event.preventDefault(); fillCarousel(ce); currentForm = 'carousel'; openModal(cModal, cBackdrop, true); return; }
    if (t.closest('[data-carousel-close]')) { event.preventDefault(); openModal(cModal, cBackdrop, false); return; }
    var bn = t.closest('[data-banner-new]'); if (bn) { event.preventDefault(); resetBanner(bn.dataset.kind, bn.dataset.fid); currentForm = 'banner'; openModal(bModal, bBackdrop, true); return; }
    var be = t.closest('[data-banner-edit]'); if (be) { event.preventDefault(); fillBanner(be); currentForm = 'banner'; openModal(bModal, bBackdrop, true); return; }
    if (t.closest('[data-banner-close]')) { event.preventDefault(); openModal(bModal, bBackdrop, false); return; }
  });
  var kindEl = qs('banner-kind'); if (kindEl) kindEl.addEventListener('change', syncBannerKind);
  var up1 = qs('carousel-file'); if (up1) up1.addEventListener('change', function () { doUpload(up1); });
  var up2 = qs('banner-file'); if (up2) up2.addEventListener('change', function () { doUpload(up2); });
  if (cModal && cModal.style.display === 'block') openModal(cModal, cBackdrop, true);
  if (bModal && bModal.style.display === 'block') openModal(bModal, bBackdrop, true);
})();
`;

export const CarouselsPage: FC<CarouselsPageProps> = (props) => {
  const editing = props.editing;
  const cValues: CarouselFormValues =
    props.formValues ??
    (editing === undefined
      ? EMPTY_CAROUSEL
      : {
          id: String(editing.id),
          title: editing.title,
          image: editing.image,
          url: editing.url,
          sort: String(editing.sort),
          visible: editing.visible === 1,
        });

  const bannerEditing = props.bannerEditing;
  const bValues: BannerFormValues =
    props.bannerFormValues ??
    (bannerEditing === undefined
      ? { ...EMPTY_BANNER, kind: props.bannerOpen === 'forum' ? 'forum' : 'home' }
      : {
          id: String(bannerEditing.id),
          kind: bannerEditing.kind,
          fid: String(bannerEditing.fid),
          title: bannerEditing.title,
          image: bannerEditing.image,
          url: bannerEditing.url,
          height: String(bannerEditing.height),
          sort: String(bannerEditing.sort),
          visible: bannerEditing.visible === 1,
        });

  const bannerModalOpen = bannerEditing !== undefined || props.bannerOpen === 'home' || props.bannerOpen === 'forum';
  const cTitleText = editing === undefined ? (cValues.id === '' ? '新增轮播图' : `编辑轮播图 #${cValues.id}`) : `编辑轮播图 #${editing.id}`;
  const bTitleText =
    bannerEditing === undefined
      ? bValues.kind === 'forum'
        ? '新增版块横幅'
        : '新增首页横幅'
      : `编辑横幅 #${bannerEditing.id}`;

  return (
    <AdminLayout
      title="轮播与横幅"
      active="carousels"
      csrfToken={props.csrfToken}
      username={props.username}
      {...(props.avatarUrl === undefined ? {} : { avatarUrl: props.avatarUrl })}
      {...(props.notice === undefined ? {} : { notice: props.notice })}
      {...(props.error === undefined ? {} : { error: props.error })}
    >
      {/* ==================== 首页轮播图 ==================== */}
      <div class="card mb-4">
        <div class="card-header d-flex justify-content-between align-items-center">
          <span>
            首页轮播图（{props.items.length} 张，仅首页显示）
            <span class="small text-muted ml-2">
              轮换时长 {props.carouselInterval ?? 5} 秒
              <a class="ml-1" href="/admin/settings?tab=carousel">
                修改
              </a>
            </span>
          </span>
          <a class="btn btn-sm btn-primary" href="/admin/carousels?new=1" data-carousel-new="1">
            新增轮播图
          </a>
        </div>
        <div class="card-body p-0">
          {props.items.length === 0 ? (
            <p class="text-muted p-3 mb-0">还没有轮播图。未配置图片时首页不显示轮播区域。</p>
          ) : (
            <table class="table table-sm mb-0">
              <thead>
                <tr>
                  <th style="width:90px">预览</th>
                  <th>标题 / 跳转</th>
                  <th style="width:64px">排序</th>
                  <th style="width:64px">显示</th>
                  <th style="width:150px">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.items.map((item) => (
                  <tr>
                    <td>
                      <img src={item.image} alt="" style="max-width:72px;max-height:40px;object-fit:cover;border:1px solid #dee2e6" />
                    </td>
                    <td>
                      <div>{item.title === '' ? <span class="text-muted">（无标题）</span> : item.title}</div>
                      <div class="small text-muted text-break">{item.url === '' ? '不可点击' : item.url}</div>
                    </td>
                    <td>{item.sort}</td>
                    <td>
                      <span class={item.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                        {item.visible === 1 ? '显示' : '隐藏'}
                      </span>
                    </td>
                    <td class="text-nowrap">
                      <a
                        class="btn btn-sm btn-outline-primary"
                        href={`/admin/carousels?edit=${item.id}`}
                        data-carousel-edit="1"
                        data-id={String(item.id)}
                        data-title={item.title}
                        data-image={item.image}
                        data-url={item.url}
                        data-sort={String(item.sort)}
                        data-visible={item.visible === 1 ? '1' : '0'}
                      >
                        编辑
                      </a>
                      <form method="post" action="/admin/carousels/delete" class="d-inline">
                        <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                        <input type="hidden" name="id" value={String(item.id)} />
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

      {/* ==================== 首页顶部横幅 ==================== */}
      <BannerSection
        title="首页顶部横幅（仅首页最顶端显示一张）"
        csrfToken={props.csrfToken}
        banners={props.homeBanners}
        kind="home"
        forums={props.forums}
      />

      {/* ==================== 版块顶部横幅 ==================== */}
      <div class="card mb-4">
        <div class="card-header">版块顶部横幅（每个版块可单独设置，显示在该版块最顶端）</div>
        <div class="card-body p-0">
          {props.forums.length === 0 ? (
            <p class="text-muted p-3 mb-0">还没有版块。</p>
          ) : (
            <table class="table table-sm mb-0 banner-table">
              <thead>
                <tr>
                  <th style="width:150px">版块</th>
                  <th style="width:90px">预览</th>
                  <th>标题 / 跳转</th>
                  <th style="width:70px">显示</th>
                  <th style="width:210px">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.forums.map((forum) => {
                  const list = props.forumBanners.get(forum.fid) ?? [];
                  return (
                    <tr>
                      <td>
                        <a href={`/f/${forum.fid}`} target="_blank" rel="noopener noreferrer">
                          {forum.name}
                        </a>
                        <div class="small text-muted">fid={forum.fid}</div>
                      </td>
                      <td>
                        {list.length === 0 ? (
                          <span class="text-muted small">—</span>
                        ) : (
                          list.map((banner) => (
                            <div class="banner-line">
                              <img class="banner-thumb" src={banner.image} alt="" />
                            </div>
                          ))
                        )}
                      </td>
                      <td>
                        {list.length === 0 ? (
                          <span class="text-muted small">未设置</span>
                        ) : (
                          list.map((banner) => (
                            <div class="banner-line">
                              <span class="small banner-row-title">
                                {banner.title === '' ? `横幅 #${banner.id}` : banner.title}
                              </span>
                              <span class="small text-muted banner-row-url">
                                {banner.url === '' ? '不可点击' : banner.url}
                              </span>
                            </div>
                          ))
                        )}
                      </td>
                      <td>
                        {list.length === 0 ? null : (
                          list.map((banner) => (
                            <div class="banner-line">
                              <span class={banner.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                                {banner.visible === 1 ? '显示' : '隐藏'}
                              </span>
                            </div>
                          ))
                        )}
                      </td>
                      <td class="text-nowrap">
                        {list.length === 0 ? (
                          <div class="banner-line">
                            <a
                              class="btn btn-sm btn-primary"
                              href={`/admin/carousels?banner=forum&fid=${forum.fid}`}
                              data-banner-new="1"
                              data-kind="forum"
                              data-fid={String(forum.fid)}
                            >
                              新增横幅
                            </a>
                          </div>
                        ) : (
                          list.map((banner, index) => (
                            <div class="banner-line">
                              <a
                                class="btn btn-sm btn-outline-primary"
                                href={`/admin/carousels?banner_edit=${banner.id}`}
                                data-banner-edit="1"
                                data-id={String(banner.id)}
                                data-kind="forum"
                                data-fid={String(banner.fid)}
                                data-title={banner.title}
                                data-image={banner.image}
                                data-url={banner.url}
                                data-height={String(banner.height)}
                                data-sort={String(banner.sort)}
                                data-visible={banner.visible === 1 ? '1' : '0'}
                              >
                                编辑
                              </a>
                              <form method="post" action="/admin/banners/delete" class="d-inline">
                                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                                <input type="hidden" name="id" value={String(banner.id)} />
                                <button class="btn btn-sm btn-outline-danger" type="submit">
                                  删除
                                </button>
                              </form>
                              {index === list.length - 1 ? (
                                <a
                                  class="btn btn-sm btn-primary"
                                  href={`/admin/carousels?banner=forum&fid=${forum.fid}`}
                                  data-banner-new="1"
                                  data-kind="forum"
                                  data-fid={String(forum.fid)}
                                >
                                  新增横幅
                                </a>
                              ) : null}
                            </div>
                          ))
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ==================== 轮播图弹窗 ==================== */}
      <div
        class={`modal fade${props.carouselModalOpen ? ' show' : ''}`}
        id="carousel-modal"
        tabindex={-1}
        role="dialog"
        aria-hidden={props.carouselModalOpen ? 'false' : 'true'}
        style={props.carouselModalOpen ? 'display:block' : 'display:none'}
      >
        <div class="modal-dialog" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="carousel-modal-title">{cTitleText}</h5>
              <button type="button" class="close" data-carousel-close="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              <form method="post" action="/admin/carousels" autocomplete="off" id="carousel-form">
                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} id="carousel-csrf" />
                <input type="hidden" id="carousel-id" name="id" value={cValues.id} />
                <div class="form-group">
                  <label for="carousel-image">图片</label>
                  <div class="input-group">
                    <input class="form-control" id="carousel-image" name="image" value={cValues.image} placeholder="/upload/banner/xxx.jpg 或 https://…" required />
                    <div class="input-group-append">
                      <button class="btn btn-outline-secondary" type="button" onclick="document.getElementById('carousel-file').click()">
                        上传
                      </button>
                    </div>
                  </div>
                  <input type="file" id="carousel-file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" />
                  <small class="form-text text-muted" id="carousel-upload-tip">
                    支持站内路径（以 / 开头）或直接粘贴 https:// 外链；单文件 ≤5MB。
                  </small>
                  <div class="alert alert-info py-2 px-3 mt-2 mb-0 small" id="carousel-size-tip">
                    <b>建议尺寸：1140 × 280 px</b>（宽高比约 4:1；2 倍图 2280 × 560）。前台宽度自适应，高度桌面 280 / 平板 220 / 手机 120 px，图片按 cover 居中裁切，重要内容请放中间。
                  </div>
                </div>
                <div class="form-group">
                  <label for="carousel-title">标题（可选，alt 用）</label>
                  <input class="form-control" id="carousel-title" name="title" value={cValues.title} maxlength={60} />
                </div>
                <div class="form-group">
                  <label for="carousel-url">点击跳转（可选，留空不可点击）</label>
                  <input class="form-control" id="carousel-url" name="url" value={cValues.url} placeholder="/t/123 或 https://…" />
                </div>
                <div class="form-row">
                  <div class="form-group col-md-6">
                    <label for="carousel-sort">排序（大在前）</label>
                    <input class="form-control" id="carousel-sort" name="sort" type="number" value={cValues.sort} step={1} />
                  </div>
                  <div class="form-group col-md-6">
                    <label class="d-block">显示</label>
                    <div class="form-check mt-2">
                      <input class="form-check-input" type="checkbox" id="carousel-visible" name="visible" value="1" checked={cValues.visible} />
                      <label class="form-check-label" for="carousel-visible">
                        前台显示
                      </label>
                    </div>
                  </div>
                </div>
                <div class="text-right">
                  <button class="btn btn-primary" type="submit" id="carousel-submit">
                    {editing === undefined && cValues.id === '' ? '确定' : '保存修改'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
      <div
        class={`modal-backdrop fade${props.carouselModalOpen ? ' show' : ''}`}
        id="carousel-modal-backdrop"
        style={props.carouselModalOpen ? 'display:block' : 'display:none'}
      />

      {/* ==================== 横幅弹窗 ==================== */}
      <div
        class={`modal fade${bannerModalOpen ? ' show' : ''}`}
        id="banner-modal"
        tabindex={-1}
        role="dialog"
        aria-hidden={bannerModalOpen ? 'false' : 'true'}
        style={bannerModalOpen ? 'display:block' : 'display:none'}
      >
        <div class="modal-dialog" role="document">
          <div class="modal-content">
            <div class="modal-header">
              <h5 class="modal-title" id="banner-modal-title">{bTitleText}</h5>
              <button type="button" class="close" data-banner-close="1" aria-label="关闭">
                <span aria-hidden="true">&times;</span>
              </button>
            </div>
            <div class="modal-body">
              <form method="post" action="/admin/banners" autocomplete="off" id="banner-form">
                <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} id="banner-csrf" />
                <input type="hidden" id="banner-id" name="id" value={bValues.id} />
                <input type="hidden" id="banner-kind" name="kind" value={bValues.kind} />
                <input type="hidden" id="banner-fid" name="fid" value={bValues.fid === '0' ? String((props.forums[0] ?? { fid: 0 }).fid) : bValues.fid} />
                <div class="form-group">
                  <label>位置</label>
                  <div class="form-control-plaintext" id="banner-location">
                    {bValues.kind === 'forum'
                      ? `版块顶部 · ${props.forums.find((f) => String(f.fid) === bValues.fid)?.name ?? `版块 ${bValues.fid}`}`
                      : '首页顶部'}
                  </div>
                </div>
                <div class="form-group">
                  <label for="banner-image">横幅图片</label>
                  <div class="input-group">
                    <input class="form-control" id="banner-image" name="image" value={bValues.image} placeholder="/upload/banner/xxx.jpg 或 https://…" required />
                    <div class="input-group-append">
                      <button class="btn btn-outline-secondary" type="button" onclick="document.getElementById('banner-file').click()">
                        上传
                      </button>
                    </div>
                  </div>
                  <input type="file" id="banner-file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" />
                  <small class="form-text text-muted" id="banner-upload-tip">
                    支持站内路径或 https:// 外链；没配图 / 隐藏时前台完全不显示。
                  </small>
                  <div class="alert alert-info py-2 px-3 mt-2 mb-0 small" id="banner-size-tip">
                    <b>建议尺寸：1140 × 140 px</b>（宽高比约 8:1；2 倍图 2280 × 280）。高度填 0 时按此自适应（手机 100 / 平板及以上 140 px），图片按 cover 居中裁切。
                  </div>
                </div>
                <div class="form-group">
                  <label for="banner-title">标题（可选，alt 用）</label>
                  <input class="form-control" id="banner-title" name="title" value={bValues.title} maxlength={60} />
                </div>
                <div class="form-group">
                  <label for="banner-url">点击跳转（可选）</label>
                  <input class="form-control" id="banner-url" name="url" value={bValues.url} placeholder="留空则不可点击" />
                </div>
                <div class="form-row">
                  <div class="form-group col-md-4">
                    <label for="banner-height">高度（px，0=自适应）</label>
                    <input class="form-control" id="banner-height" name="height" type="number" value={bValues.height} step={1} min={0} max={600} />
                  </div>
                  <div class="form-group col-md-4">
                    <label for="banner-sort">排序（大在前）</label>
                    <input class="form-control" id="banner-sort" name="sort" type="number" value={bValues.sort} step={1} />
                  </div>
                  <div class="form-group col-md-4">
                    <label class="d-block">显示</label>
                    <div class="form-check mt-2">
                      <input class="form-check-input" type="checkbox" id="banner-visible" name="visible" value="1" checked={bValues.visible} />
                      <label class="form-check-label" for="banner-visible">
                        前台显示
                      </label>
                    </div>
                  </div>
                </div>
                <div class="text-right">
                  <button class="btn btn-primary" type="submit" id="banner-submit">
                    {bannerEditing === undefined && bValues.id === '' ? '确定' : '保存修改'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
      <div
        class={`modal-backdrop fade${bannerModalOpen ? ' show' : ''}`}
        id="banner-modal-backdrop"
        style={bannerModalOpen ? 'display:block' : 'display:none'}
      />

      {/* 版块 fid → 名称映射：横幅弹窗的「位置」展示用 */}
      <span id="banner-forum-names" hidden style="display:none">
        {props.forums.map((forum) => (
          <span data-fid={`${forum.fid}`} data-name={forum.name} />
        ))}
      </span>

      <script dangerouslySetInnerHTML={{ __html: CAROUSEL_BANNER_SCRIPT }} />
    </AdminLayout>
  );
};

/** 首页/其他同类横幅列表卡片（新增按钮 + 行内编辑/删除） */
const BannerSection: FC<{
  title: string;
  csrfToken: string;
  banners: readonly BannerRow[];
  kind: string;
  forums: readonly ForumAdminRow[];
}> = (props) => (
  <div class="card mb-4">
    <div class="card-header d-flex justify-content-between align-items-center">
      <span>{props.title}</span>
      <a class="btn btn-sm btn-primary" href={`/admin/carousels?banner=${props.kind}`} data-banner-new="1" data-kind={props.kind} data-fid="0">
        新增横幅
      </a>
    </div>
    <div class="card-body p-0">
      {props.banners.length === 0 ? (
        <p class="text-muted p-3 mb-0">还没有横幅。未配置图片时首页不显示横幅区域。</p>
      ) : (
        <table class="table table-sm mb-0">
          <thead>
            <tr>
              <th style="width:90px">预览</th>
              <th>标题 / 跳转</th>
              <th style="width:80px">高度</th>
              <th style="width:64px">排序</th>
              <th style="width:64px">显示</th>
              <th style="width:150px">操作</th>
            </tr>
          </thead>
          <tbody>
            {props.banners.map((banner) => (
              <tr>
                <td>
                  <img src={banner.image} alt="" style="max-width:72px;max-height:40px;object-fit:cover;border:1px solid #dee2e6" />
                </td>
                <td>
                  <div>{banner.title === '' ? <span class="text-muted">（无标题）</span> : banner.title}</div>
                  <div class="small text-muted text-break">{banner.url === '' ? '不可点击' : banner.url}</div>
                </td>
                <td>{banner.height === 0 ? '自适应' : `${banner.height}px`}</td>
                <td>{banner.sort}</td>
                <td>
                  <span class={banner.visible === 1 ? 'badge badge-success' : 'badge badge-secondary'}>
                    {banner.visible === 1 ? '显示' : '隐藏'}
                  </span>
                </td>
                <td class="text-nowrap">
                  <a
                    class="btn btn-sm btn-outline-primary"
                    href={`/admin/carousels?banner_edit=${banner.id}`}
                    data-banner-edit="1"
                    data-id={String(banner.id)}
                    data-kind={banner.kind}
                    data-fid={String(banner.fid)}
                    data-title={banner.title}
                    data-image={banner.image}
                    data-url={banner.url}
                    data-height={String(banner.height)}
                    data-sort={String(banner.sort)}
                    data-visible={banner.visible === 1 ? '1' : '0'}
                  >
                    编辑
                  </a>
                  <form method="post" action="/admin/banners/delete" class="d-inline">
                    <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                    <input type="hidden" name="id" value={String(banner.id)} />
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
);
