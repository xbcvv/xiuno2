/**
 * 站点基础布局 —— 按 xiuno 原版前端结构复刻。
 *
 * 结构与旧站 `view/htm/header.inc.htm` / `footer.inc.htm` 一致：
 * - 顶部 `header#header.navbar.navbar-expand-lg.navbar-dark.bg-dark`：左 logo + 版块导航，右 搜索/登录
 * - `<main id="body"><div class="container">`，页面内容自行铺 `.row`（`col-lg-9 main` + `col-lg-3 aside`）
 * - 底部 `footer#footer.text-muted.small.bg-dark.py-4.mt-3`
 *
 * 样式：旧站 bootstrap.css + bootstrap-bbs.css + 本项目 site.css（图标墙/倒计时/标签行）。
 * 所有动态文本走 JSX 子节点（自动转义）；只有 `safeHtml()` 包装过的片段不转义。
 */

import type { Child, FC } from 'hono/jsx';
import { assetUrl } from './asset-version.js';
import type { LinkRow } from '../repo.js';
import { linkTarget, safeLinkUrl } from './utils.js';

/** 站点信息（来自 settings，路由每次请求现读） */
export interface SiteInfo {
  readonly name: string;
  /** 站点介绍图片（设置项 site.image，显示在站点描述上方） */
  readonly image?: string;
  readonly description: string;
  readonly keywords: string;
  readonly icp: string;
  readonly footer: string;
}

/** `site.name` 为空时的兜底名 */
export const DEFAULT_SITE_NAME = 'xiuno2';

/** 空站点信息（错误页兜底用） */
export const DEFAULT_SITE_INFO: SiteInfo = {
  name: DEFAULT_SITE_NAME,
  image: '',
  description: '',
  keywords: '',
  icp: '',
  footer: '',
};

/** 标题高亮样式：`enabled=false` 时完全不渲染高亮 */
export interface HighlightStyle {
  readonly enabled: boolean;
  /** 已过白名单的颜色值（全站兜底色）；空串表示未配置 */
  readonly color: string;
  /**
   * 旧站 huux_hlight 的 5 档配色 / 字重（来自 `highlight.conf`，下标 0 = 1 档）。
   * 仅用于解释旧库遗留的 `threads.hlight = '1'..'5'`，新数据直接存颜色。
   */
  readonly legacy?: readonly { readonly color: string; readonly weight: number }[] | undefined;
}

/** 关闭状态的高亮样式（错误页兜底用） */
export const HIGHLIGHT_OFF: HighlightStyle = { enabled: false, color: '' };

/**
 * 当前登录用户（旧站 `header_nav.inc.htm` 的三种状态）：
 * - 未登录：只显示「登录」；
 * - 已登录：头像 + 用户名（链到资料页）；
 * - 管理员：额外显示「后台」；
 * - 已登录始终显示「退出」。
 */
export { assetUrl };

export interface LayoutUser {
  readonly uid: number;
  readonly username: string;
  /** 头像地址；空串表示用默认头像 */
  readonly avatarUrl: string;
  readonly isAdmin: boolean;
}

/** 导航栏版块项（首页/版块页共用的顶部导航） */
export interface NavForum {
  readonly fid: number;
  readonly name: string;
}

export interface LayoutProps {
  title: string;
  site: SiteInfo;
  highlight: HighlightStyle;
  headerLinks: readonly LinkRow[];
  /** 顶部导航的版块列表；缺省时只显示「首页」 */
  navForums?: readonly NavForum[];
  /** 当前激活的 fid（0 表示首页），用于导航高亮 */
  activeFid?: number;
  /** 额外 <script src>（如首页倒计时），相对站点根 */
  scripts?: readonly string[];
  /** 当前登录用户；缺省视为游客（显示登录按钮） */
  user?: LayoutUser | undefined;
  /** 退出登录用的 CSRF token（已登录时由路由传入） */
  csrfToken?: string | undefined;
  children: Child;
}

export const Layout: FC<LayoutProps> = (props) => {
  const { site, highlight } = props;
  const navForums = props.navForums ?? [];
  const activeFid = props.activeFid ?? 0;
  const scripts = props.scripts ?? [];
  // 颜色值已过白名单（十六进制或 CSS 颜色名），拼进 <style> 无法逃逸出声明块。
  // v1.0.20：`.hl` 只作旧版全站统一色的兜底；每条主题自带颜色走内联 style（见 utils.hlightInlineStyle）。
  const extraCss = highlight.enabled && highlight.color !== '' ? `.hl{color:${highlight.color}}` : '';

  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title === '' ? site.name : `${props.title} - ${site.name}`}</title>
        {site.description === '' ? null : <meta name="description" content={site.description} />}
        {site.keywords === '' ? null : <meta name="keywords" content={site.keywords} />}
        <link rel="shortcut icon" href={assetUrl('/static/img/favicon.ico')} />
        <link rel="stylesheet" href={assetUrl('/static/css/bootstrap.css')} />
        <link rel="stylesheet" href={assetUrl('/static/css/bootstrap-bbs.css')} />
        <link rel="stylesheet" href={assetUrl('/static/css/site.css')} />
        <link rel="stylesheet" href={assetUrl('/static/css/syntax.css')} />
        <link rel="stylesheet" href={assetUrl('/static/css/shortcodes.css')} />
        <link rel="stylesheet" href={assetUrl('/static/css/editor.css')} />
        {extraCss === '' ? null : <style dangerouslySetInnerHTML={{ __html: extraCss }} />}
      </head>
      <body>
        <header class="navbar navbar-expand-lg navbar-dark bg-dark" id="header">
          <div class="container">
            <button class="navbar-toggler" type="button" aria-label="展开菜单">
              <span class="navbar-toggler-icon" />
            </button>

            <a class="navbar-brand text-truncate" href="/">
              <img src={assetUrl('/static/img/logo.png')} class="logo-2" alt={site.name} />
            </a>

            <div class="collapse navbar-collapse" id="nav">
              {/* 左侧：版块 */}
              <ul class="navbar-nav mr-auto">
                <li class={`nav-item home${activeFid === 0 ? ' active' : ''}`}>
                  <a class="nav-link" href="/">
                    首页
                  </a>
                </li>
                {navForums.map((forum) => (
                  <li class={`nav-item${activeFid === forum.fid ? ' active' : ''}`}>
                    <a class="nav-link" href={`/f/${forum.fid}`}>
                      {forum.name === '' ? `版块 ${forum.fid}` : forum.name}
                    </a>
                  </li>
                ))}
                {props.headerLinks.map((link) => (
                  <li class="nav-item">
                    <a
                      class="nav-link"
                      href={safeLinkUrl(link.url)}
                      target={linkTarget(link.target)}
                      rel="noopener noreferrer"
                    >
                      {link.title}
                    </a>
                  </li>
                ))}
              </ul>

              {/* 右侧：用户区 */}
              <ul class="navbar-nav">
                <li class="nav-item">
                  <a class="nav-link" href="/search">
                    <i class="icon-search" /> 搜索
                  </a>
                </li>
                {props.user === undefined ? (
                  <li class="nav-item">
                    <a class="nav-link" href="/login">
                      <i class="icon-user" /> 登录
                    </a>
                  </li>
                ) : (
                  <li class="nav-item username">
                    <a class="nav-link" href="/my">
                      <img class="avatar-1" src={props.user.avatarUrl === '' ? '/static/img/avatar.png' : props.user.avatarUrl} alt="" />{' '}
                      {props.user.username}
                    </a>
                  </li>
                )}
                {props.user !== undefined && props.user.isAdmin ? (
                  <li class="nav-item">
                    <a class="nav-link" href="/admin">
                      <i class="icon-home" /> 后台
                    </a>
                  </li>
                ) : null}
                {props.user === undefined ? null : (
                  <li class="nav-item">
                    <a class="nav-link" href="/logout" title="退出登录">
                      <i class="icon-sign-out" /> 退出
                    </a>
                  </li>
                )}
              </ul>
            </div>
          </div>
        </header>

        <main id="body">
          <div class="container">{props.children}</div>
        </main>

        <footer class="text-muted small bg-dark py-4 mt-3" id="footer">
          <div class="container">
            <div class="row">
              <div class="col">
                <a class="text-white mr-3" href="/">
                  首页
                </a>
                <a class="text-white mr-3" href="/search">
                  搜索
                </a>
              </div>
              <div class="col text-right">
                <span>{site.name}</span>
                {site.footer === '' ? null : <span class="ml-2">{site.footer}</span>}
                {site.icp === '' ? null : <span class="ml-2">{site.icp}</span>}
              </div>
            </div>
          </div>
        </footer>

        {scripts.map((src) => (
          <script src={assetUrl(src)} />
        ))}
        <a id="back-to-top" href="#header" aria-label="回到顶部" title="回到顶部">
          <i class="icon-arrow-up" />
        </a>
        <script src={assetUrl('/static/js/back-to-top.js')} />
      </body>
    </html>
  );
};
