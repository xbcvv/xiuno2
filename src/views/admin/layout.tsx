/**
 * 后台外壳：按 xiuno 原版后台布局复刻。
 *
 * 结构：深色顶部导航（`navbar navbar-expand-md navbar-dark bg-dark`）→ `.container`
 * → 页面标题 → 内容卡片 → 页脚。样式复用前台同一套 Bootstrap 4 + bootstrap-bbs.css，
 * 不再使用自绘侧栏。
 */

import type { Child, FC } from 'hono/jsx';
import { CSRF_HIDDEN_FIELD } from '../../session.js';
import { assetUrl } from '../asset-version.js';

export interface AdminLayoutProps {
  title: string;
  /** 当前菜单 key：dashboard / settings / forums / carousels / links / accounts */
  active: 'dashboard' | 'settings' | 'forums' | 'threads' | 'carousels' | 'links' | 'accounts' | '';
  csrfToken: string;
  /** 右上角显示的账号名（未登录页面传空） */
  username?: string | undefined;
  /** 右上角头像地址（已由路由层算好） */
  avatarUrl?: string | undefined;
  children: Child;
  /** 已有 flash 文案 */
  notice?: string | undefined;
  /** 错误文案 */
  error?: string | undefined;
}

const ADMIN_STYLES = `
body{background:#f5f6f8;color:#212529}
#header .navbar-brand{font-weight:600}
#header .nav-link{color:rgba(255,255,255,.78)}
#header .nav-link:hover,#header .nav-link.active{color:#fff}
#header .avatar-1{width:24px;height:24px;border-radius:50%;object-fit:cover;margin-right:6px;vertical-align:middle}
/* 顶部链接统一盒高 + 垂直居中（头像/文字/按钮基线对齐） */
#header .navbar-nav{align-items:center}
#header .navbar-nav>li{display:flex;align-items:center;height:38px}
#header .navbar-nav .nav-link{display:inline-flex;align-items:center;height:38px;padding-top:0;padding-bottom:0;line-height:1.5}
#header .navbar-nav .btn-link.nav-link{height:38px}
#header .navbar-nav form{display:flex;align-items:center;margin:0}
/* 弹窗内容超高时在弹窗体内滚动，不再被视口裁掉。
   v1.0.18：高度直接用视口单位封顶，不再用 max-height:100%（父级高度不确定时百分比会失效，
   表现为「弹窗长到视口外、底部看不见」）。 */
.modal-dialog{max-height:calc(100vh - 4rem);display:flex;flex-direction:column}
.modal-content{max-height:calc(100vh - 4rem);display:flex;flex-direction:column}
.modal-header,.modal-footer{flex:0 0 auto}
.modal-body{overflow-y:auto;flex:1 1 auto;min-height:0;overscroll-behavior:contain}
/* 弹窗内的标签表：自带滚动条（滑块）+ 表头吸顶，标签再多也不撑高弹窗 */
.forum-tags-scroll{max-height:42vh;overflow-y:auto;overscroll-behavior:contain}
.forum-tags-scroll thead th{position:sticky;top:0;z-index:2;background:#fff;box-shadow:inset 0 -1px 0 #dee2e6}
/* 版块横幅行：缩略图/标题/状态/按钮 垂直居中、不折行（对齐修复） */
.banner-table td{vertical-align:top}
.banner-table td .banner-line{height:34px}
.banner-line{display:flex;flex-wrap:nowrap;align-items:center;gap:8px}
.banner-line+.banner-line{margin-top:2px}
.banner-thumb{flex:0 0 auto;width:64px;height:30px;object-fit:cover;border:1px solid #dee2e6;border-radius:2px;display:block}
.banner-row-title{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.banner-row-url{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.banner-line .btn{display:inline-flex;align-items:center;height:28px;padding-top:0;padding-bottom:0}
.banner-line form{display:inline-flex;margin:0}
#body{padding-top:20px;padding-bottom:30px}
#body > .container > h3{font-size:22px;margin-bottom:16px}
.card{margin-bottom:16px;border-radius:6px}
.card-header{background:#fff;font-weight:600}
.form-group label.col-form-label{font-weight:600;color:#495057}
.table th,.table td{vertical-align:middle}
.admin-footer{color:#6c757d;font-size:12px;text-align:center;padding:18px 0 6px}
.admin-tabs{margin-bottom:16px}
.admin-tabs .btn{font-size:14px}
.admin-tabs .btn.active{color:#fff}
.auth-wrap{max-width:460px;margin:7vh auto 40px;padding:0 15px}
/* 版块图标（v1.0.19）：列表缩略图 + 弹窗预览（后台只加载 bootstrap 与 ADMIN_STYLES，样式必须放这里） */
.forum-icon-thumb{width:40px;height:40px;object-fit:contain}
.forum-icon-preview{flex:0 0 auto;width:64px;height:64px;object-fit:contain;border:1px solid #dee2e6;border-radius:4px;background:#fff}
.forum-icon-field{flex:1 1 auto;min-width:0}
`;

const NAV_ITEMS: ReadonlyArray<{ key: AdminLayoutProps['active']; href: string; label: string }> = [
  { key: 'dashboard', href: '/admin', label: '后台' },
  { key: 'settings', href: '/admin/settings', label: '设置' },
  { key: 'forums', href: '/admin/forums', label: '版块' },
  { key: 'threads', href: '/admin/threads/mods', label: '主题运营' },
  { key: 'carousels', href: '/admin/carousels', label: '轮播与横幅' },
  { key: 'links', href: '/admin/links', label: '链接' },
  { key: 'accounts', href: '/admin/accounts', label: '账号管理' },
];

const AdminHead: FC<{ title: string }> = (props) => (
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>{`${props.title} · 后台`}</title>
    <link rel="stylesheet" href={assetUrl('/static/css/bootstrap.css')} />
    <link rel="stylesheet" href={assetUrl('/static/css/bootstrap-bbs.css')} />
    <style dangerouslySetInnerHTML={{ __html: ADMIN_STYLES }} />
  </head>
);

/** 后台完整外壳 */
export const AdminLayout: FC<AdminLayoutProps> = (props) => (
  <html lang="zh-CN">
    <AdminHead title={props.title} />
    <body>
      <header id="header">
        <nav class="navbar navbar-expand-md navbar-dark bg-dark">
          <div class="container">
            <a class="navbar-brand" href="/admin">
              xiuno2
            </a>
            <ul class="navbar-nav mr-auto">
              {NAV_ITEMS.map((item) => (
                <li class="nav-item">
                  <a class={`nav-link${item.key === props.active ? ' active' : ''}`} href={item.href}>
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
            <ul class="navbar-nav">
              {props.username === undefined || props.username === '' ? (
                <li class="nav-item">
                  <a class="nav-link" href="/admin/login">
                    登录
                  </a>
                </li>
              ) : (
                <>
                  <li class="nav-item">
                    <a class="nav-link" href="/my">
                      <img class="avatar-1" src={props.avatarUrl === undefined || props.avatarUrl === '' ? '/static/img/avatar.png' : props.avatarUrl} alt="" />
                      已登录：{props.username}
                    </a>
                  </li>
                  <li class="nav-item">
                    <a class="nav-link" href="/">
                      前台
                    </a>
                  </li>
                  <li class="nav-item">
                    <form method="post" action="/admin/logout" class="form-inline">
                      <input type="hidden" name={CSRF_HIDDEN_FIELD} value={props.csrfToken} />
                      <button class="btn btn-link nav-link" type="submit">
                        退出
                      </button>
                    </form>
                  </li>
                </>
              )}
            </ul>
          </div>
        </nav>
      </header>
      <main id="body">
        <div class="container">
          <h3>{props.title}</h3>
          {props.notice === undefined || props.notice === '' ? null : (
            <div class="alert alert-success py-2">{props.notice}</div>
          )}
          {props.error === undefined || props.error === '' ? null : (
            <div class="alert alert-danger py-2">{props.error}</div>
          )}
          {props.children}
          <div class="admin-footer">
            Powered by xiuno2 · <a href="https://qwenpaw.agentscope.io/" target="_blank" rel="noopener noreferrer">QwenPaw</a>
          </div>
        </div>
      </main>
    </body>
  </html>
);

/** 登录 / 初始化页专用外壳（顶部导航 + 居中卡片，同 xiuno 后台登录） */
export interface AdminAuthLayoutProps {
  title: string;
  children: Child;
  error?: string | undefined;
}

export const AdminAuthLayout: FC<AdminAuthLayoutProps> = (props) => (
  <html lang="zh-CN">
    <AdminHead title={props.title} />
    <body>
      <header id="header">
        <nav class="navbar navbar-expand-md navbar-dark bg-dark">
          <div class="container">
            <a class="navbar-brand" href="/">
              xiuno2
            </a>
            <ul class="navbar-nav ml-auto">
              <li class="nav-item">
                <a class="nav-link" href="/">
                  返回站点
                </a>
              </li>
            </ul>
          </div>
        </nav>
      </header>
      <div class="auth-wrap">
        <div class="card">
          <div class="card-header">{props.title}</div>
          <div class="card-body">
            {props.error === undefined || props.error === '' ? null : (
              <div class="alert alert-danger py-2">{props.error}</div>
            )}
            {props.children}
          </div>
        </div>
        <p class="text-center text-muted small">
          <a href="/">返回站点首页</a>
        </p>
      </div>
    </body>
  </html>
);
