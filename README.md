# xiuno2

用现代技术栈重新实现的轻量论坛（Light Forum）：带后台管理、标签、搜索、附件、短代码、主题运营等能力，单进程 / 单容器 / 单文件 SQLite，部署极轻。

> **本项目不是 Xiuno BBS 官方版本，与原作者无隶属关系。** 关于原作者、上游、致谢与我们的改动，见下面第一、二、三节。

- 版本：从 `1.0.0` 起（当前 `1.0.31`）
- 技术栈：Node.js 24 LTS · Hono 4.x · TypeScript strict · better-sqlite3（WAL）
- 部署：单容器单进程；提供 GitHub 预构建镜像（GHCR），也支持 Docker Compose、Docker 直接运行、直接跑 Node.js（见「部署方式」）
- 运行期数据：`/data/xiuno2`（`xiuno2.db`、`upload/`、`media/`、`log/`）

## 部署方式

四种部署方式任选其一；`DATA_DIR` 必须持久化（数据库、上传、媒体、日志都在里面）。

### 方式一：直接拉取 GitHub 预构建镜像（GHCR，最省事）

本仓库由 GitHub Actions 自动构建多架构镜像并发布到 GitHub Container Registry，**公开可拉、无需登录**：

```sh
docker pull ghcr.io/xbcvv/xiuno2:latest

mkdir -p ./data && sudo chown -R 10001:10001 ./data
docker run -d \
  --name xiuno2-app \
  --restart always \
  --memory 256m \
  -p 40034:3000 \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DATA_DIR=/data/xiuno2 \
  -v "$PWD/data:/data/xiuno2" \
  ghcr.io/xbcvv/xiuno2:latest

curl -fsS http://127.0.0.1:40034/healthz
```

或用 compose 直接引用镜像（不写 `build:`，不拉源码）：

```yaml
services:
  app:
    image: ghcr.io/xbcvv/xiuno2:latest
    restart: unless-stopped
    mem_limit: 256m
    ports:
      - "40034:3000"
    environment:
      NODE_ENV: production
      PORT: "3000"
      DATA_DIR: /data/xiuno2
    volumes:
      - ./data:/data/xiuno2
```

- 镜像名：`ghcr.io/xbcvv/xiuno2`，架构：`linux/amd64` + `linux/arm64`（Apple Silicon / ARM 服务器可直接跑）。
- 标签规则：`latest` **每次发布自动指向最新构建**（push `main` 或打 `v*` tag 都会重建并移动 `latest`）；另有具体版本号（如 `1.0.31` / `v1.0.31`）、`main`、`sha-<短哈希>` 便于回滚或锁定版本。
- 升级到最新：`docker pull ghcr.io/xbcvv/xiuno2:latest` 后重建容器即可（`docker compose pull && docker compose up -d`）；需要可复现时把 `latest` 换回具体版本号。
- 包为公共可见性（public）；若你 `docker pull` 遇到 403/401，多为本机曾登录过别的 GHCR 账号，执行 `docker logout ghcr.io` 后重试。
- 镜像内含 `HEALTHCHECK`（`/healthz`），数据目录挂载属主须为 `10001`。
- 镜像由 [.github/workflows/docker.yml](.github/workflows/docker.yml) 构建：push 到 `main` 或打 `v*` tag 自动发布；也可在仓库 **Actions → Build and publish Docker image → Run workflow** 手动触发；PR 走同一工作流但只构建 + 冒烟（不推送）。想在自己仓库里发布，fork 后工作流会自动推到 `ghcr.io/<你的用户名>/xiuno2`。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `40034`（镜像内为 `3000`） | HTTP 监听端口 |
| `DATA_DIR` | `/data/xiuno2` | 运行期数据目录：`xiuno2.db`、`media/`、`upload/`、`log/` |
| `MEDIA_DIR` | `<DATA_DIR>/media` | 站点运营图目录（图标墙 / 轮播 / 横幅 / 版块图），一般无需单独设置 |
| `DB_PATH` | `<DATA_DIR>/xiuno2.db` | SQLite 数据库文件路径 |
| `NODE_ENV` | `development` | 生产环境请设为 `production` |

### 方式二：Docker Compose（从源码本地构建）

```sh
docker compose up -d --build
# 旧版 Docker（无 compose 插件）用连字符版：docker-compose up -d --build
```

仓库自带 `docker-compose.yml`：默认把 `${XIUNO2_DATA_DIR:-./data}` 挂到容器 `/data/xiuno2`，端口 `40034:3000`，内存上限 `256m`，`restart: always`，网络为 `bridge`。

```sh
# 自定义数据目录与对外端口
XIUNO2_DATA_DIR=/srv/xiuno2-data docker compose up -d --build
docker compose ps
docker compose logs -f app
curl -fsS http://127.0.0.1:40034/healthz
```

> 容器内进程以 **uid 10001** 运行。宿主机挂载目录若由 root 创建，请先 `chown -R 10001:10001 /srv/xiuno2-data`，否则会出现数据库只读或上传失败。

### 方式三：Docker 直接运行（本地构建，不写 compose）

```sh
docker build -t xiuno2-app:1.0.31 .

mkdir -p ./data
sudo chown -R 10001:10001 ./data          # 容器内 uid 10001

docker run -d \
  --name xiuno2-app \
  --restart always \
  --memory 256m \
  -p 40034:3000 \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e DATA_DIR=/data/xiuno2 \
  -v "$PWD/data:/data/xiuno2" \
  xiuno2-app:1.0.31

curl -fsS http://127.0.0.1:40034/healthz
```

- 镜像只暴露一个数据目录 `/data/xiuno2`，且自带 `HEALTHCHECK`（请求 `/healthz`）；`docker ps` 的 STATUS 会显示 `healthy`。
- 升级：重新 `docker build` 新 tag → 备份数据库 → `docker rm -f xiuno2-app` → 用同样参数启动新镜像（数据目录不变）。
- 只需要映射 `DATA_DIR` 一个卷，不需要也不要映射源码目录。

### 方式四：直接运行 Node.js（不用 Docker）

要求 Node.js ≥ 24。

```sh
npm ci
npm run build
DATA_DIR=./data PORT=40034 NODE_ENV=production node dist/src/server.js
```

- 生产环境可精简依赖：`npm ci && npm run build && npm prune --omit=dev`。
- 运行目录需保留项目里的 `public/`（静态资源按 `dist/` 相对位置定位）。
- 默认端口 `40034`，用 `PORT` 覆盖；默认 `DATA_DIR` 为 `/data/xiuno2`，本地运行请显式指定相对目录。
- 常驻可用 systemd（示例）：

```ini
[Unit]
Description=xiuno2 forum
After=network.target

[Service]
WorkingDirectory=/opt/xiuno2
Environment=NODE_ENV=production
Environment=PORT=40034
Environment=DATA_DIR=/var/lib/xiuno2
ExecStart=/usr/bin/node dist/src/server.js
Restart=always
User=xiuno2

[Install]
WantedBy=multi-user.target
```

### 反向代理（HTTPS）

放到 Nginx / Caddy 后面即可。Nginx 示例：

```nginx
server {
    listen 80;
    server_name forum.example.com;
    client_max_body_size 32m;   # 至少大于允许的附件大小

    location / {
        proxy_pass http://127.0.0.1:40034;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

`X-Forwarded-Proto: https` 必须正确传递，否则后台会话 Cookie 不会带 `Secure` 标志。

### 备份与升级

```sh
# 备份数据库（SQLite 在线备份；WAL 模式下不要直接 cp 数据库文件）
sqlite3 /data/xiuno2/xiuno2.db ".backup '/backup/xiuno2-$(date +%F-%H%M%S).db'"

# 媒体与附件都在 DATA_DIR 内，整目录备份即可
tar czf /backup/xiuno2-data-$(date +%F).tgz -C /data/xiuno2 media upload
```

升级步骤：拉新代码 → 重新构建镜像（或重新 `npm run build`）→ 备份数据库 → 重建容器 / 重启进程（`DATA_DIR` 保持不动）。启动时会自动执行幂等的数据库迁移。

## 首次启动：请自己设置强口令

本项目**不提供任何默认账号或默认密码**。空库首次启动后：

1. 浏览器打开 `http://<你的主机>:3000/admin/setup`
   （直接访问 `/admin/login` 也会自动跳到这里）
2. 设置管理员用户名、邮箱与密码 —— **密码至少 8 个字符**
3. 提交后自动登录并跳到后台；该初始化入口随即永久关闭（再访问返回 409）

> 没有默认口令是有意的：默认口令一旦写进仓库，仓库公开后等于向全网公布。
> 也**不支持**用环境变量种入管理员，避免配置泄漏导致弱口令。
> 若初始化页被抢先访问（刚部署、尚未初始化的窗口期），请清空数据目录重新部署。

已有管理员的库（升级场景）完全不受影响：启动时不会触碰用户表，也不会新建账号。

## 文档

- `README.md` — 本文件：项目定位、上游来源与致谢、与原版的差异
- `THIRD_PARTY_NOTICES.md` — 第三方来源与被参考原插件的逐一说明
- `LICENSE` — MIT

## 目录

```
src/        应用源码
scripts/    构建与门禁脚本（资源版本戳等）
public/     静态资源（CSS / JS / 字体）
test/       Vitest 门禁测试
data/       运行期数据（gitignore，仅提交 .gitkeep）
```

## 本地门禁

```sh
npm run lint    # tsc --noEmit
npm test        # vitest
npm run build
```

---

## 一、关于原作者的说明（重要）

本项目是 **Xiuno BBS 4.0** 所提供能力的一次**重写（rewrite）**，并非 Xiuno BBS 的官方发行版、分支或商业版本，也不代表原作者的观点或背书。

- **原始项目**：Xiuno BBS（轻论坛系统，PHP + MySQL，前端 Bootstrap 4 + jQuery 3）
- **原作者 / 版权方**：**xiuno.com**（社区通称「老黄」/ Xiuno），原官网为 `https://www.xiuno.com`
- **原始代码版权声明**：Xiuno BBS 4.0 源码头部标注 `Copyright (C) xiuno.com`（4.0 文件头另有 `Copyright (C) 2015 xiuno.com`）
- **上游参考仓库**（社区镜像，供查阅与比对）：
  - <https://github.com/aiminet/xiunobbs4.0>（仓库标注 MIT License；最后推送 2020-07）
  - <https://github.com/xiulab/xiunobbs>（官方 Git 曾托管于 git.oschina.net/xiuno/xiunobbs；最后推送 2022-04）
  - 插件集合：<https://github.com/xiulab/xn_plugins>（最后推送 2022-04）

### 项目状态：原作者已停止维护

**截至 2026-12，原作者已放弃 Xiuno BBS 项目，原官网 `xiuno.com`、老版插件站 `xiuno.vip`、`plugin.xiuno.com` 与官方社区 `bbs.xiuno.com` 均已无法访问**（实测连接超时 / 无响应）；上游社区镜像仓库自 2020–2022 年后不再有提交。

由此带来的影响，请读者知悉：

- Xiuno BBS 4.0（PHP 版）**不再有任何官方更新或安全补丁**，其插件市场（在线安装 / 升级）**已不可用**，插件也无法再获得维护者支持。
- 本项目 xiuno2 是**独立重写**的全新实现，**不依赖**上述任何站点、仓库或原插件代码；官网失效不影响本项目的构建与运行（本项目不含任何指向 xiuno 站点的运行时请求）。
- 本项目不承诺兼容旧版插件（PHP 插件无法在 xiuno2 上运行）；旧插件代码若仍在使用，其风险由使用者自行承担。

**本仓库不包含任何 Xiuno BBS 的 PHP 源代码**，也没有复制其代码；仅在「功能行为、数据结构语义、交互方式」层面做了兼容性参考（见下文）。Xiuno BBS 的名称、标识与相关权利归原作者所有。

## 二、致谢

原站启用过的一批社区插件，其**功能定义与数据语义**是本项目对齐的对象。感谢这些插件的作者与维护者（部分插件元数据未署名，此处按插件名致谢）：

| 能力 | 参考的原插件 |
| --- | --- |
| 精华主题（三级） | `xn_digest` |
| 置顶（版块 / 全局） | `mod_top` / `xn_top` |
| 主题标题高亮与加粗 | `huux_hlight` |
| 帖子增强（楼主标识、查看数等） | `haya_post_info`（作者：deatil） |
| 帖子附件增强 | `haya_post_attach_lite`（作者：deatil） |
| 标签系统 | `xn_tag` |
| 短代码（网盘卡片 / 代码块 / 折叠等） | `abs_shortcode`、`till_shortcode_pack`、`till_shortcode_netdisk` |
| 导航与图标墙 | `a8c5_icolist_cat`、`lh_nav_url`、`xn_nav_2` |
| 后台扩展设置 | `huux_set` |
| 代码高亮 | `xn_syntax_hightlighter` |
| 全文搜索 | `xn_search` |
| 友情链接 | `xn_friendlink` |
| 阅读权限 | `tt_read` |
| 人生倒计时 | `fox_countdown` |
| 神回复 | `tianapi_godreply` |
| 轮播 / 横幅 | `a8c5_carousel`、`ax_three_banner` |
| 图片预览 | `zz_iqismart_img_preview` |
| 可视化编辑器 | `xn_tinymce`、`huux_tinymce`、`xn_umeditor` |

> **关于这些插件**：本项目的对应功能是**用 TypeScript 重新实现**的，**没有使用或复制任何原插件的 PHP 代码**；仅参考其公开的功能定义与数据语义。**不提供插件兼容，也不做兼容承诺**；原插件的著作权归各自作者所有。由于原作者已停止维护、插件站已下线，这些插件本身也不再有更新与安全支持。

## 三、我们做了什么（与原版的差异）

一句话：**不是移植、不是 fork、不是给 PHP 打补丁，而是用 TypeScript 从零重写**，只保留「用户能感知到的功能与数据口径」。

### 1. 技术栈整体替换

| 维度 | 原 Xiuno BBS 4.0 | 本项目 xiuno2 |
| --- | --- | --- |
| 语言 / 运行时 | PHP 7 | **Node.js 24 LTS + TypeScript（strict）** |
| Web 框架 | 自带 route / 模板 | **Hono 4** + 服务端渲染 |
| 数据库 | MySQL + XCache/Yac/Redis/Memcached | **SQLite（better-sqlite3，WAL）单文件** |
| 部署形态 | PHP-FPM + Nginx/Apache + DB | **单容器单进程**（Docker） |
| 扩展机制 | 插件目录 + hook/overwrite + 插件市场 | **无运行时插件机制**，能力内置为模块 |
| 前端 | Bootstrap 4 + jQuery 3 | 服务端渲染 HTML + 原生 JS（无前端框架） |
| 密码哈希 | `md5(明文 + salt)` | **scrypt**（`scrypt$salt$hash`），旧哈希首次登录即升级 |

### 2. 功能重建（原 20+ 插件 → 内置模块）

- **内容渲染**：HTML 白名单消毒 + UBB 渲染双管线；UBB 支持 `b i u strike color size font url img code quote list table hr` 等，短代码支持网盘卡片 `[netdisk]`、代码块、`[tabs]`、折叠 `[collapse]`、`[github]`、`[bilibili]` 等；未知标签转义后原样输出，不吞内容不抛异常。
- **主题运营**：精华 0–3 级、置顶 0/1/3（版块/全局）、标题高亮颜色 + 加粗，合并为一个后台模块；计数口径与原站一致。
- **社区功能**：版块与主题列表、发帖回复、附件与图片上传、标签、全文搜索（SQLite）、友情链接、顶部导航与首页图标墙、轮播与横幅、阅读权限、签到、倒计时、神回复（可选外部 API，Key 留空自动禁用）。
- **后台**：概览、设置中心（按模块分组的设置槽）、版块、主题运营、轮播与横幅、链接与图标墙、友链、账号管理、附件等；所有运营图统一上传落盘。
- **首次部署安全**：不预置任何默认账号或默认密码，空库首次启动走 `/admin/setup` 让使用者自设强口令（≥8 位）；初始化入口建号后永久关闭。
- **后台账号体系**：管理员在后台建立账号，不做前台自助注册；修改密码强制 ≥8 位。

### 3. 明确没做的事

- **不复制** 原 Xiuno 的 PHP 源码、模板与插件代码。
- **不提供**插件市场 / 运行时 hook 机制（能力已内置）。
- **不包含**原站的数据库、上传文件、密钥或任何运行期数据（`data/` 仅提交 `.gitkeep`）。

## 四、许可

本项目代码以 MIT 许可发布（见 `LICENSE`）；上游与第三方组件的归属见 `THIRD_PARTY_NOTICES.md`。
