/**
 * 1.0.28 回归：页面内联脚本必须能被浏览器解析（v1.0.28 曾因注释里写了通配 Accept 字面值
 * 含块注释结束符，导致 /admin/links 整段脚本语法错误 —— 弹窗的 X 关闭、上传按钮点击全部失效）。
 *
 * 这类错误 vitest 平时测不到（测试只测服务端响应），这里把渲染出来的每个内联 <script>
 * 交给 JS 引擎编译一遍（new Function 只编译不执行），任何语法错误都会立刻失败。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 从 HTML 中提取所有非空的内联 script 源码 */
function inlineScripts(html: string): string[] {
  const out: string[] = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const code = m[1] ?? '';
    if (code.trim() !== '') out.push(code);
  }
  return out;
}

describe('内联脚本语法门禁', () => {
  it('后台全部含弹窗的页面：内联脚本都能被 JS 引擎编译', async () => {
    const { client } = await setupFirstAdmin(env);
    // 造一条主题，供前台主题页（管理弹窗）渲染
    env.db.prepare("INSERT INTO forums (fid, name) VALUES (1, '测试版块')").run();
    env.db
      .prepare(
        "INSERT INTO threads (tid, fid, uid, subject, create_date, last_date, firstpid, posts) VALUES (1, 1, 1, '测试主题', 1766800000, 1766800000, 1, 1)",
      )
      .run();
    env.db
      .prepare("INSERT INTO posts (pid, tid, uid, isfirst, create_date, message) VALUES (1, 1, 1, 1, 1766800000, '内容')")
      .run();

    const pages = [
      '/admin/links',
      '/admin/links?slot=header',
      '/admin/links?slot=home_panel',
      '/admin/links?slot=friendlink',
      '/admin/accounts',
      '/admin/forums',
      '/admin/carousels',
      '/admin/threads/mods',
      '/admin/settings',
      '/t/1',
    ];
    const clientTyped = client as TestClient;
    let checked = 0;
    for (const url of pages) {
      const res = await clientTyped.get(url);
      expect(res.status, `GET ${url}`).toBe(200);
      const html = await res.text();
      for (const code of inlineScripts(html)) {
        checked += 1;
        let err: unknown = null;
        try {
          // 只做语法编译，不执行
          new Function(code);
        } catch (e) {
          err = e;
        }
        expect(err, `内联脚本语法错误 @ ${url}: ${(err as Error | null)?.message ?? ''}`).toBeNull();
      }
    }
    // 确认这条测试真的检查到了脚本（页面里有内联脚本，不是空跑）
    expect(checked).toBeGreaterThanOrEqual(8);
  });
});
