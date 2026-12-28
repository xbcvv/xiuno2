/**
 * 统一错误页。
 *
 * `site` / `highlight` 省略时用兜底值（设置读取失败也不能让错误页再抛错）。
 */

import type { FC } from 'hono/jsx';
import { DEFAULT_SITE_INFO, HIGHLIGHT_OFF, Layout, type HighlightStyle, type SiteInfo } from './layout.js';
import type { LinkRow } from '../repo.js';

export interface ErrorPageProps {
  status: number;
  message: string;
  headerLinks?: readonly LinkRow[];
  site?: SiteInfo;
  highlight?: HighlightStyle;
}

const STORE_TITLE: Readonly<Record<number, string>> = {
  400: '请求有误',
  403: '访问被拒绝',
  404: '页面不存在',
  500: '服务器内部错误',
};

export function errorTitle(status: number): string {
  return STORE_TITLE[status] ?? '出错了';
}

export const ErrorPage: FC<ErrorPageProps> = (props) => (
  <Layout
    title={`${props.status} ${errorTitle(props.status)}`}
    headerLinks={props.headerLinks ?? []}
    site={props.site ?? DEFAULT_SITE_INFO}
    highlight={props.highlight ?? HIGHLIGHT_OFF}
  >
    <div class="card">
      <div class="card-body">
        <h4 class="mb-3">
          {props.status} {errorTitle(props.status)}
        </h4>
        <p class="text-muted">{props.message}</p>
        <a class="btn btn-primary" href="/">
          返回首页
        </a>
      </div>
    </div>
  </Layout>
);
