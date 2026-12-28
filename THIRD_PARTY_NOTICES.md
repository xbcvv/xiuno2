# 第三方与上游致谢（THIRD PARTY NOTICES）

本仓库为独立重写实现（TypeScript / Node.js），**不包含**任何 Xiuno BBS 或其插件的 PHP 源代码。
以下列出在功能定义、数据语义与交互设计上被参考的对象，以便正确归属权利与致谢。

## 1. Xiuno BBS（原始项目）

- 名称：Xiuno BBS（含 4.0 版本）
- 作者 / 版权方：**xiuno.com**（社区通称「老黄」/ Xiuno）
- 原官网：`https://www.xiuno.com`（**已无法访问**）
- **项目状态（2026-12 核实）**：原作者已停止维护并放弃该项目；`xiuno.com`、`xiuno.vip`、`plugin.xiuno.com`、`bbs.xiuno.com` 均实测连接失败（HTTP 000），插件市场与在线更新不可用。上游镜像仓库最后推送时间为 2020-07（aiminet）与 2022-04（xiulab）。
- 原始源码版权声明：`Copyright (C) xiuno.com`（4.0 版本文件头亦见 `Copyright (C) 2015 xiuno.com`）
- 上游仓库（社区镜像，供查阅）：
  - <https://github.com/aiminet/xiunobbs4.0> — 仓库标注 MIT License（`Copyright (c) 2020 aiminet`，为镜像方的打包声明）
  - <https://github.com/xiulab/xiunobbs> — 早期官方 Git 托管于 `git.oschina.net/xiuno/xiunobbs`
  - <https://github.com/xiulab/xn_plugins> — 原版自带插件集合

### 使用边界

- 本项目**未复制**上述代码，仅参考其公开的功能行为（例如精华分级、置顶档位、标题高亮的字段语义），并以全新代码与全新数据结构实现。
- 「Xiuno」「Xiuno BBS」等名称与标识归原作者所有；本项目名 `xiuno2` 仅用于说明功能来源与目标，不表示官方关系、赞助或背书。
- 若原作者认为命名或致谢方式不妥，请提交 issue，我们会按原作者意愿调整。

## 2. 社区插件（能力参考与致谢）

| 原插件 | 提供的能力 | 本项目对应实现 |
| --- | --- | --- |
| `xn_digest` | 精华主题（一至三级，列表图标标示） | `threads.digest`（0–3） |
| `mod_top` / `xn_top` | 置顶（版块 / 全局） | `threads.top`（0/1/3） |
| `huux_hlight` | 主题标题高亮（含档位与字重） | `threads.hlight` / `threads.hlight_bold` |
| `haya_post_info`（作者：deatil） | 帖子增强（楼主标识、查看数等） | 主题页 / 列表渲染 |
| `haya_post_attach_lite`（作者：deatil） | 帖子附件增强 | 附件上传与展示 |
| `xn_tag` | 标签系统（分类、多维） | `tags` / `tag_threads` |
| `abs_shortcode`、`till_shortcode_pack`、`till_shortcode_netdisk` | 短代码（网盘卡片、代码块、折叠、标签页等） | `src/message/shortcodes.ts` |
| `a8c5_icolist_cat`、`lh_nav_url`、`xn_nav_2` | 首页图标墙 / 导航自定义链接 | `links` + 链接分组 |
| `huux_set` | 后台扩展设置 | `settings` 表 + `/admin/settings` |
| `xn_syntax_hightlighter` | 代码高亮 | 内容渲染代码块 |
| `xn_search` | 全文搜索 | `/search`（SQLite 查询实现） |
| `xn_friendlink` | 友情链接 | 友链模块 |
| `tt_read` | 阅读权限（登录可见 / 回帖可见） | `read.*` 设置槽 |
| `fox_countdown` | 人生倒计时卡片 | 首页侧栏组件 |
| `tianapi_godreply` | 神回复（外部 API） | 神回复模块（Key 留空自动禁用，一言兜底） |
| `a8c5_carousel`、`ax_three_banner` | 轮播与横幅 | 后台轮播/横幅 + 首页渲染 |
| `zz_iqismart_img_preview` | 图片预览 | 前台脚本 |
| `xn_tinymce`、`huux_tinymce`、`xn_umeditor` | 可视化编辑器 | 内置编辑器（原生 JS） |

> 说明：部分插件的 `conf.json` 未填写作者字段，故此处按插件名致谢；如你知道确切作者并希望更正，欢迎提 issue / PR。

### 插件使用声明

1. **未使用原插件代码**：表中的能力由本项目用 TypeScript 重新实现，仓库中不含任何原插件的 PHP 文件或代码片段；列名仅用于说明「参考了哪个插件的公开功能定义」。
2. **不做兼容承诺**：xiuno2 不加载旧版 PHP 插件，也不保证与旧插件的数据结构完全一致。
3. **版权归属**：各原插件（若有）的著作权归其各自作者所有；本项目不对其主张任何权利。
4. **维护状态**：原作者已停止维护、插件站点已下线，原插件不会再有更新或安全修复；本项目与这些插件的作者无隶属或合作关系。

## 3. 运行时依赖

- Hono（MIT）、better-sqlite3（MIT）、@hono/node-server（MIT）、TypeScript（Apache-2.0）、Vitest（MIT）等，详见 `package.json` 与各自仓库的许可声明。
- 前端静态资源（Bootstrap、Font Awesome 等）如包含于 `public/`，其许可随文件保留，遵循各自项目的许可条款。
