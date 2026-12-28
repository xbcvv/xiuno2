/**
 * 用户中心（旧站 my.htm / my.common.template.htm 结构）。
 *
 * 左侧 `col-lg-2`：头像卡片 + 菜单（个人资料 / 修改头像 / 修改密码 / 论坛帖子）；
 * 右侧 `col-lg-10`：卡片内 nav-tabs + 内容。
 */

import type { FC } from 'hono/jsx';
import type { LinkRow, ThreadListRow } from '../repo.js';
import { Layout, type HighlightStyle, type LayoutUser, type SiteInfo } from './layout.js';
import { ThreadItem } from './home.js';

export type ProfileTab = 'profile' | 'avatar' | 'password' | 'threads';

export interface ProfileData {
  uid: number;
  gid: number;
  username: string;
  email: string;
  mobile: string;
  qq: string;
  threads: number;
  posts: number;
  credits: number;
  golds: number;
  rmbs: number;
  createDate: number;
  loginDate: number;
  logins: number;
  avatarUrl: string;
}

export interface ProfilePageProps {
  user: LayoutUser;
  csrfToken: string;
  site: SiteInfo;
  highlight: HighlightStyle;
  headerLinks: readonly LinkRow[];
  profile: ProfileData;
  tab: ProfileTab;
  threads: readonly ThreadListRow[];
  avatarMaxKb: number;
  notice?: string | undefined;
  error?: string | undefined;
}

const fmtTime = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return '—';
  const date = new Date(value * 1000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const TabLink: FC<{ tab: ProfileTab; active: ProfileTab; href: string; children: unknown }> = (props) => (
  <li class="nav-item">
    <a class={`nav-link${props.tab === props.active ? ' active' : ''}`} href={props.href}>
      {props.children}
    </a>
  </li>
);

const ProfileTable: FC<{ profile: ProfileData }> = (props) => (
  <table class="table table-striped table-sm mb-0">
    <tbody>
      <tr>
        <td class="text-muted" width="120">
          用户名
        </td>
        <td>
          {props.profile.username}
          {props.profile.gid === 1 ? <span class="badge badge-info ml-2">管理员</span> : null}
        </td>
      </tr>
      <tr>
        <td class="text-muted">UID</td>
        <td>{props.profile.uid}</td>
      </tr>
      <tr>
        <td class="text-muted">邮箱</td>
        <td>{props.profile.email}</td>
      </tr>
      <tr>
        <td class="text-muted">手机</td>
        <td>{props.profile.mobile === '' ? '—' : props.profile.mobile}</td>
      </tr>
      <tr>
        <td class="text-muted">QQ</td>
        <td>{props.profile.qq === '' ? '—' : props.profile.qq}</td>
      </tr>
      <tr>
        <td class="text-muted">主题 / 帖子</td>
        <td>
          {props.profile.threads} / {props.profile.posts}
        </td>
      </tr>
      <tr>
        <td class="text-muted">积分 / 金币 / 人民币</td>
        <td>
          {props.profile.credits} / {props.profile.golds} / {props.profile.rmbs}
        </td>
      </tr>
      <tr>
        <td class="text-muted">注册时间</td>
        <td>{fmtTime(props.profile.createDate)}</td>
      </tr>
      <tr>
        <td class="text-muted">最后登录</td>
        <td>
          {fmtTime(props.profile.loginDate)}（累计 {props.profile.logins} 次）
        </td>
      </tr>
    </tbody>
  </table>
);

export const ProfilePage: FC<ProfilePageProps> = (props) => {
  const { profile, tab } = props;
  return (
    <Layout
      title="用户中心"
      headerLinks={props.headerLinks}
      navForums={[]}
      activeFid={0}
      site={props.site}
      highlight={props.highlight}
      user={props.user}
      csrfToken={props.csrfToken}
    >
      <div class="row">
        <div class="col-lg-2 d-none d-lg-block aside">
          <div class="card card-user-info mb-3">
            <div class="m-3 text-center">
              <a href="/my" tabindex={-1}>
                <img class="avatar-5" src={profile.avatarUrl} alt="" />
              </a>
              <h5 class="mt-2 mb-0">
                <a href="/my">{profile.username}</a>
              </h5>
              <div class="small text-muted mt-1">UID {profile.uid}</div>
            </div>
          </div>
          <div class="list-group list-group-flush small">
            <a class={`list-group-item list-group-item-action${tab === 'profile' ? ' active' : ''}`} href="/my">
              个人资料
            </a>
            <a
              class={`list-group-item list-group-item-action${tab === 'avatar' ? ' active' : ''}`}
              href="/my?tab=avatar"
            >
              修改头像
            </a>
            <a
              class={`list-group-item list-group-item-action${tab === 'password' ? ' active' : ''}`}
              href="/my?tab=password"
            >
              修改密码
            </a>
            <a
              class={`list-group-item list-group-item-action${tab === 'threads' ? ' active' : ''}`}
              href="/my?tab=threads"
            >
              论坛帖子
            </a>
            {props.user.isAdmin ? (
              <a class="list-group-item list-group-item-action" href="/admin">
                管理后台
              </a>
            ) : null}
          </div>
        </div>

        <div class="col-lg-10 main">
          {props.notice === undefined ? null : <div class="alert alert-success py-2">{props.notice}</div>}
          {props.error === undefined ? null : <div class="alert alert-danger py-2">{props.error}</div>}

          <div class="card">
            <div class="card-header">
              <ul class="nav nav-tabs card-header-tabs">
                <TabLink tab="profile" active={tab} href="/my">
                  个人资料
                </TabLink>
                <TabLink tab="password" active={tab} href="/my?tab=password">
                  修改密码
                </TabLink>
                <TabLink tab="avatar" active={tab} href="/my?tab=avatar">
                  修改头像
                </TabLink>
                <TabLink tab="threads" active={tab} href="/my?tab=threads">
                  论坛帖子
                </TabLink>
              </ul>
            </div>
            <div class="card-body">
              {tab === 'profile' ? <ProfileTable profile={profile} /> : null}

              {tab === 'avatar' ? (
                <form method="post" action="/my/avatar" enctype="multipart/form-data">
                  <input type="hidden" name="_csrf" value={props.csrfToken} />
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label text-right">当前头像：</label>
                    <div class="col-md-10">
                      <img class="avatar-5" src={profile.avatarUrl} alt="" />
                    </div>
                  </div>
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label text-right">选择图片：</label>
                    <div class="col-md-10">
                      <input type="file" class="form-control-file" name="file" accept="image/png,image/jpeg,image/gif,image/webp" required />
                      <small class="form-text text-muted">
                        支持 PNG / JPG / GIF / WebP，不超过 {props.avatarMaxKb} KB。上传后立即生效。
                      </small>
                    </div>
                  </div>
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label"></label>
                    <div class="col-md-3">
                      <button type="submit" class="btn btn-primary btn-block">
                        上传头像
                      </button>
                    </div>
                  </div>
                </form>
              ) : null}

              {tab === 'password' ? (
                <form method="post" action="/my/password">
                  <input type="hidden" name="_csrf" value={props.csrfToken} />
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label text-right">当前密码：</label>
                    <div class="col-md-4">
                      <input type="password" class="form-control" name="old_password" autocomplete="current-password" required />
                    </div>
                  </div>
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label text-right">新密码：</label>
                    <div class="col-md-4">
                      <input type="password" class="form-control" name="new_password" autocomplete="new-password" required />
                      <small class="form-text text-muted">至少 8 个字符。</small>
                    </div>
                  </div>
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label text-right">确认新密码：</label>
                    <div class="col-md-4">
                      <input type="password" class="form-control" name="new_password2" autocomplete="new-password" required />
                    </div>
                  </div>
                  <div class="form-group row">
                    <label class="col-md-2 form-control-label"></label>
                    <div class="col-md-3">
                      <button type="submit" class="btn btn-primary btn-block">
                        保存
                      </button>
                    </div>
                  </div>
                </form>
              ) : null}

              {tab === 'threads' ? (
                props.threads.length === 0 ? (
                  <div class="text-center text-muted py-4">你还没有发布过主题。</div>
                ) : (
                  <ul class="list-unstyled threadlist mb-0">
                    {props.threads.map((thread) => (
                      <ThreadItem thread={thread} highlight={props.highlight} />
                    ))}
                  </ul>
                )
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
};
