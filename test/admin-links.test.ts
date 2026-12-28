import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CSRF_COOKIE, TestClient, makeEnv, setupFirstAdmin, type TestEnv } from './admin-helpers.js';
import { safeLinkUrl } from '../src/views/utils.js';

let env: TestEnv;

beforeEach(() => {
  env = makeEnv();
});

afterEach(() => {
  env.cleanup();
});

/** 已登录 + CSRF 就绪 */
async function ready(): Promise<{ client: TestClient; token: string }> {
  const { client } = await setupFirstAdmin(env);
  const token = await client.primeCsrf('/admin/links');
  return { client, token };
}

function linksBySlot(slot: string): Array<{ id: number; title: string; url: string; group_id: number; sort: number; visible: number }> {
  return env.db
    .prepare('SELECT id, title, url, group_id, sort, visible FROM links WHERE slot = ? ORDER BY id ASC')
    .all(slot) as never;
}

describe('links 模块：新增 / 更新 / 删除', () => {
  it('新增 header 链接 → 302 且落库（slot 正确）', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      group_id: '0',
      title: '书签导航',
      url: 'https://list.example.com:88',
      icon: '',
      sort: '10',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slot=header');

    const rows = linksBySlot('header');
    expect(rows.length).toBe(1);
    expect(rows[0]?.title).toBe('书签导航');
    expect(rows[0]?.url).toBe('https://list.example.com:88');
    expect(rows[0]?.sort).toBe(10);
    expect(rows[0]?.visible).toBe(1);
  });

  it('更新链接：标题 / 地址 / 排序 / 可见性 / target 全部生效', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      group_id: '0',
      title: '旧标题',
      url: 'https://old.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    const id = linksBySlot('header')[0]!.id;

    const res = await client.post('/admin/links', {
      _csrf: token,
      id: String(id),
      slot: 'header',
      group_id: '0',
      title: '新标题',
      url: 'https://new.example.com/path',
      icon: '/img/nav/a.png',
      sort: '99',
      target: '_self',
      visible: '',
    });
    expect(res.status).toBe(302);

    const row = env.db.prepare('SELECT * FROM links WHERE id = ?').get(id) as {
      title: string;
      url: string;
      sort: number;
      target: string;
      visible: number;
      icon: string;
    };
    expect(row.title).toBe('新标题');
    expect(row.url).toBe('https://new.example.com/path');
    expect(row.sort).toBe(99);
    expect(row.target).toBe('_self');
    expect(row.visible).toBe(0);
    expect(row.icon).toBe('/img/nav/a.png');
    // 更新不新增行
    expect(linksBySlot('header').length).toBe(1);
  });

  it('删除链接：带 id 的 POST 生效', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      group_id: '0',
      title: '待删除',
      url: 'https://del.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    const id = linksBySlot('home_panel')[0]!.id;

    const res = await client.post('/admin/links/delete', {
      _csrf: token,
      id: String(id),
      slot: 'home_panel',
    });
    expect(res.status).toBe(302);
    expect(linksBySlot('home_panel').length).toBe(0);
  });

  it('删除不存在的 id 不报错（幂等）', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links/delete', { _csrf: token, id: '99999', slot: 'header' });
    expect(res.status).toBe(302);
  });

  it('更新不存在的 id → 400 并回填表单错误', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links', {
      _csrf: token,
      id: '424242',
      slot: 'header',
      title: 'x',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('链接不存在');
  });

  it('空标题 / 空地址被拒（400）', async () => {
    const { client, token } = await ready();
    const emptyTitle = await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '  ',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(emptyTitle.status).toBe(400);
    expect(await emptyTitle.text()).toContain('标题不能为空');

    const emptyUrl = await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: 't',
      url: '',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(emptyUrl.status).toBe(400);
    expect(linksBySlot('header').length).toBe(0);
  });

  it('非法 slot 被拒（400）且不落库', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links', {
      _csrf: token,
      slot: 'sidebar',
      title: 't',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(400);
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM links').get() as { n: number }).toEqual({ n: 0 });
  });
});

describe('URL 白名单：javascript: 等危险地址被拒', () => {
  const dangerous: ReadonlyArray<{ url: string; why: string }> = [
    { url: 'javascript:alert(1)', why: 'javascript 伪协议' },
    { url: 'JAVASCRIPT:alert(1)', why: '大小写变体' },
    { url: '  javascript:alert(1)', why: '前导空格' },
    { url: 'java\tscript:alert(1)', why: '内嵌制表符' },
    { url: 'data:text/html,<script>alert(1)</script>', why: 'data 伪协议' },
    { url: 'vbscript:msgbox(1)', why: 'vbscript' },
    { url: '//evil.example.com/x', why: '协议相对' },
    { url: '/\\evil.example.com', why: '反斜杠变体' },
    { url: 'http://', why: '缺少主机' },
    { url: '/t/1" onclick="alert(1)', why: '站内路径带引号（属性注入）' },
  ];

  for (const item of dangerous) {
    it(`${item.why} 被拒：${item.url.slice(0, 40)}`, async () => {
      const { client, token } = await ready();
      const res = await client.post('/admin/links', {
        _csrf: token,
        slot: 'header',
        title: '恶意',
        url: item.url,
        icon: '',
        sort: '0',
        target: '_blank',
        visible: '1',
      });
      // 要么 400 明确拒绝，要么保存时已归一化为 '#'（safeLinkUrl 回落）——本实现是明确拒绝
      expect(res.status).toBe(400);
      expect(linksBySlot('header').length).toBe(0);
    });
  }

  it('safeLinkUrl 对危险地址回落 #（视图层最后一道）', () => {
    expect(safeLinkUrl('javascript:alert(1)')).toBe('#');
    expect(safeLinkUrl('data:text/html,x')).toBe('#');
    expect(safeLinkUrl('//evil.com')).toBe('#');
    expect(safeLinkUrl('https://ok.example.com')).toBe('https://ok.example.com');
    expect(safeLinkUrl('/t/1')).toBe('/t/1');
  });

  it('合法地址（https / 站内相对路径）可保存', async () => {
    const { client, token } = await ready();
    for (const url of ['https://example.com/a?b=1#c', '/t/123', '/img/nav/x.png']) {
      const form = {
        _csrf: token,
        slot: 'header',
        title: `ok-${url}`,
        url,
        icon: '',
        sort: '0',
        target: '_blank',
        visible: '1',
      };
      const res = await client.post('/admin/links', form);
      expect(res.status, `应接受 ${url}`).toBe(302);
    }
    expect(linksBySlot('header').length).toBe(3);
  });

  it('图标地址只允许站内路径或 http(s)：javascript: 被拒', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: 't',
      url: 'https://example.com',
      icon: 'javascript:alert(1)',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(400);
    expect(linksBySlot('header').length).toBe(0);
  });
});

describe('分组 CRUD', () => {
  it('新建分区 → 落库（title/sort）', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links/groups', {
      _csrf: token,
      action: 'save',
      title: 'NAS程序',
      sort: '100',
    });
    expect(res.status).toBe(302);

    const groups = env.db.prepare('SELECT id, title, sort FROM link_groups ORDER BY id').all() as Array<{
      id: number;
      title: string;
      sort: number;
    }>;
    expect(groups.length).toBe(1);
    expect(groups[0]?.title).toBe('NAS程序');
    expect(groups[0]?.sort).toBe(100);
  });

  it('更新分区：改名与改排序', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links/groups', { _csrf: token, action: 'save', title: '旧分区', sort: '1' });
    const id = (env.db.prepare('SELECT id FROM link_groups LIMIT 1').get() as { id: number }).id;

    const res = await client.post('/admin/links/groups', {
      _csrf: token,
      action: 'save',
      id: String(id),
      title: '常用网站',
      sort: '90',
    });
    expect(res.status).toBe(302);

    const row = env.db.prepare('SELECT title, sort FROM link_groups WHERE id = ?').get(id) as {
      title: string;
      sort: number;
    };
    expect(row.title).toBe('常用网站');
    expect(row.sort).toBe(90);
    expect((env.db.prepare('SELECT COUNT(*) AS n FROM link_groups').get() as { n: number }).n).toBe(1);
  });

  it('空分区名被拒（400）', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links/groups', { _csrf: token, action: 'save', title: '   ', sort: '1' });
    expect(res.status).toBe(400);
    expect((env.db.prepare('SELECT COUNT(*) AS n FROM link_groups').get() as { n: number }).n).toBe(0);
  });

  it('删除分区：分区消失，其下链接转为「未分组」（不静默丢数据）', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links/groups', { _csrf: token, action: 'save', title: '临时分区', sort: '10' });
    const groupId = (env.db.prepare('SELECT id FROM link_groups LIMIT 1').get() as { id: number }).id;
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      group_id: String(groupId),
      title: '分区内链接',
      url: 'https://in.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });

    const res = await client.post('/admin/links/groups', {
      _csrf: token,
      action: 'delete',
      id: String(groupId),
    });
    expect(res.status).toBe(302);

    expect((env.db.prepare('SELECT COUNT(*) AS n FROM link_groups').get() as { n: number }).n).toBe(0);
    const link = env.db.prepare('SELECT group_id, title FROM links WHERE title = ?').get('分区内链接') as
      | { group_id: number; title: string }
      | undefined;
    expect(link, '删除分区不应删除链接').toBeDefined();
    expect(link?.group_id).toBe(0);
  });

  it('home_panel 链接指向不存在的分区 → 400', async () => {
    const { client, token } = await ready();
    const res = await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      group_id: '777',
      title: '孤儿链接',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('分区不存在');
    expect(linksBySlot('home_panel').length).toBe(0);
  });
});

describe('header 与 home_panel 互不影响', () => {
  it('两个 slot 的数据各自独立查询与渲染', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      group_id: '0',
      title: '导航项',
      url: 'https://nav.example.com',
      icon: '',
      sort: '10',
      target: '_blank',
      visible: '1',
    });
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      group_id: '0',
      title: '图标墙项',
      url: 'https://panel.example.com',
      icon: '/img/nav/panel.png',
      sort: '5',
      target: '_blank',
      visible: '1',
    });

    expect(linksBySlot('header').map((r) => r.title)).toEqual(['导航项']);
    expect(linksBySlot('home_panel').map((r) => r.title)).toEqual(['图标墙项']);

    const headerPage = await client.get('/admin/links?slot=header');
    const headerBody = await headerPage.text();
    expect(headerBody).toContain('导航项');
    expect(headerBody).not.toContain('图标墙项');

    const panelPage = await client.get('/admin/links?slot=home_panel');
    const panelBody = await panelPage.text();
    expect(panelBody).toContain('图标墙项');
    expect(panelBody).not.toContain('导航项');
  });

  it('更新 header 链接不会改动 home_panel 数据（分别按 slot 更新）', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '头',
      url: 'https://h.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      title: '墙',
      url: 'https://p.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    const headerId = linksBySlot('header')[0]!.id;
    const panelId = linksBySlot('home_panel')[0]!.id;

    await client.post('/admin/links', {
      _csrf: token,
      id: String(headerId),
      slot: 'header',
      title: '头-改',
      url: 'https://h2.example.com',
      icon: '',
      sort: '2',
      target: '_blank',
      visible: '1',
    });

    expect(linksBySlot('header')[0]?.title).toBe('头-改');
    const panel = linksBySlot('home_panel')[0]!;
    expect(panel.id).toBe(panelId);
    expect(panel.title).toBe('墙');
    expect(panel.url).toBe('https://p.example.com');
  });

  it('删除 header 链接不影响 home_panel 行数', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '头',
      url: 'https://h.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      title: '墙',
      url: 'https://p.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    const headerId = linksBySlot('header')[0]!.id;

    await client.post('/admin/links/delete', { _csrf: token, id: String(headerId), slot: 'header' });

    expect(linksBySlot('header').length).toBe(0);
    expect(linksBySlot('home_panel').length).toBe(1);
  });

  it('首页图标墙只取 home_panel，顶部导航只取 header（前台渲染互不串）', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '仅顶部',
      url: 'https://h.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      title: '仅图标墙',
      url: 'https://p.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '1',
    });

    const home = await env.app.request('/', { headers: { accept: 'text/html' } });
    const homeBody = await home.text();
    expect(homeBody).toContain('仅顶部');
    expect(homeBody).toContain('仅图标墙');
  });

  it('GET /admin/links 的 slot 参数非法时回落到 header（不抛错）', async () => {
    const { client } = await ready();
    const res = await client.get('/admin/links?slot=hacker');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('顶部导航');
  });

  it('隐藏链接（visible=0）在后台仍可见，前台不展示', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '隐藏项',
      url: 'https://hidden.example.com',
      icon: '',
      sort: '1',
      target: '_blank',
      visible: '',
    });

    const admin = await client.get('/admin/links?slot=header');
    expect(await admin.text()).toContain('隐藏项');

    const home = await env.app.request('/', { headers: { accept: 'text/html' } });
    expect(await home.text()).not.toContain('隐藏项');
  });
});

describe('链接页渲染与 CSRF', () => {
  it('GET /admin/links 返回 200 且含三个 tab；顶部导航只走弹窗，不展示分区管理', async () => {
    const { client } = await ready();
    const res = await client.get('/admin/links');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('顶部导航');
    expect(body).toContain('首页图标墙');
    expect(body).toContain('友情链接');
    // 1.0.26：顶部导航也是弹窗式，弹窗里没有图标字段与上传按钮
    expect(body).toContain('id="link-modal"');
    expect(body).not.toContain('id="link-icon-file"');
    expect(body).not.toContain('分区管理');
  });

  it('首页图标墙：表单在弹窗内，弹窗内含图标上传与分区管理', async () => {
    const { client } = await ready();
    const res = await client.get('/admin/links?slot=home_panel');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('id="link-modal"');
    expect(body).toContain('data-link-new="1"');
    // 上传改由弹窗内按钮 AJAX 触发，页面不再出现独立 multipart 表单
    expect(body).toContain('id="link-icon-file"');
    expect(body).toContain('id="link-icon-upload"');
    expect(body).toContain("fetch('/admin/links/upload-icon'");
    expect(body).toContain('分区管理');
  });

  it('首页图标墙：?new=1 弹窗默认打开，?edit=<id> 弹窗回填', async () => {
    const { client, token } = await ready();
    const newRes = await client.get('/admin/links?slot=home_panel&new=1');
    const newBody = await newRes.text();
    expect(newBody).toContain('id="link-modal"');
    expect(newBody).toContain('modal fade show');

    await client.post('/admin/links', {
      _csrf: token,
      slot: 'home_panel',
      title: '弹窗编辑项',
      url: 'https://modal.example.com',
      icon: '',
      sort: '5',
      target: '_blank',
      visible: '1',
    });
    const id = linksBySlot('home_panel')[0]!.id;
    const editRes = await client.get(`/admin/links?slot=home_panel&edit=${id}`);
    const editBody = await editRes.text();
    expect(editBody).toContain(`编辑链接 #${id}`);
    expect(editBody).toContain('value="弹窗编辑项"');
    expect(editBody).toContain('modal fade show');
  });

  it('无 CSRF 的新增链接 POST → 403 且不落库', async () => {
    const { client } = await ready();
    const res = await client.post('/admin/links', {
      slot: 'header',
      title: '无token',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });
    expect(res.status).toBe(403);
    expect(linksBySlot('header').length).toBe(0);
  });

  it('编辑态：?edit=<id> 回填表单且页面出现「编辑链接」', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '可编辑项',
      url: 'https://edit.example.com',
      icon: '',
      sort: '3',
      target: '_blank',
      visible: '1',
    });
    const id = linksBySlot('header')[0]!.id;

    const res = await client.get(`/admin/links?slot=header&edit=${id}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`编辑链接 #${id}`);
    expect(body).toContain('value="可编辑项"');
  });

  it('标题中的 HTML 被转义（XSS 防护）', async () => {
    const { client, token } = await ready();
    await client.post('/admin/links', {
      _csrf: token,
      slot: 'header',
      title: '<script>alert(1)</script>',
      url: 'https://example.com',
      icon: '',
      sort: '0',
      target: '_blank',
      visible: '1',
    });

    const res = await client.get('/admin/links?slot=header');
    const body = await res.text();
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('测试辅助：CSRF token 就是 cookie 值', async () => {
    const { client } = await ready();
    expect(client.getCookie(CSRF_COOKIE)).toMatch(/^[0-9a-f]{64}$/);
  });
});
