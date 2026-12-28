-- xiuno2 数据库结构（version = 1）
-- 全部 CREATE 语句幂等；时间字段统一为 Unix 秒整数。
-- 字段名以旧站实测为准（例如 attaches.create_date，而非 dateline）。

CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 用户。密码策略：legacy-md5 = md5(明文 + legacy_salt)，首登后升级 argon2id。
CREATE TABLE IF NOT EXISTS users (
  uid           INTEGER PRIMARY KEY,
  gid           INTEGER NOT NULL DEFAULT 0,
  email         TEXT NOT NULL UNIQUE,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  legacy_salt   TEXT,
  password_algo TEXT NOT NULL DEFAULT 'legacy-md5',
  mobile        TEXT NOT NULL DEFAULT '',
  qq            TEXT NOT NULL DEFAULT '',
  threads       INTEGER NOT NULL DEFAULT 0,
  posts         INTEGER NOT NULL DEFAULT 0,
  credits       INTEGER NOT NULL DEFAULT 0,
  golds         INTEGER NOT NULL DEFAULT 0,
  rmbs          INTEGER NOT NULL DEFAULT 0,
  create_ip     INTEGER NOT NULL DEFAULT 0,
  create_date   INTEGER NOT NULL DEFAULT 0,
  login_ip      INTEGER NOT NULL DEFAULT 0,
  login_date    INTEGER NOT NULL DEFAULT 0,
  logins        INTEGER NOT NULL DEFAULT 0,
  avatar        TEXT NOT NULL DEFAULT '',
  digests       INTEGER NOT NULL DEFAULT 0,
  digests_3     INTEGER NOT NULL DEFAULT 0,
  bind_gift     INTEGER NOT NULL DEFAULT 0,
  is_follow     INTEGER NOT NULL DEFAULT 0
);

-- 用户组（保留旧站 gid 语义，本期只存不用）
CREATE TABLE IF NOT EXISTS groups (
  gid         INTEGER PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  creditsfrom INTEGER NOT NULL DEFAULT 0,
  creditsto   INTEGER NOT NULL DEFAULT 0,
  isdelete    INTEGER NOT NULL DEFAULT 0
);

-- 版块（banner_* 为本项目新增：版块页顶部横幅，空串=不显示）
-- 存量库由 `ensureRuntimeSchema()` 用 ALTER TABLE 幂等补列。
CREATE TABLE IF NOT EXISTS forums (
  fid         INTEGER PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  brief       TEXT NOT NULL DEFAULT '',
  announcement TEXT NOT NULL DEFAULT '',
  orderby     INTEGER NOT NULL DEFAULT 0,
  create_date INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1,
  icon        TEXT NOT NULL DEFAULT ''
);

-- 主题
CREATE TABLE IF NOT EXISTS threads (
  tid        INTEGER PRIMARY KEY,
  fid        INTEGER NOT NULL,
  uid        INTEGER NOT NULL,
  subject    TEXT NOT NULL DEFAULT '',
  create_date INTEGER NOT NULL DEFAULT 0,
  last_date  INTEGER NOT NULL DEFAULT 0,
  views      INTEGER NOT NULL DEFAULT 0,
  posts      INTEGER NOT NULL DEFAULT 0,
  images     INTEGER NOT NULL DEFAULT 0,
  files      INTEGER NOT NULL DEFAULT 0,
  closed     INTEGER NOT NULL DEFAULT 0,
  firstpid   INTEGER NOT NULL DEFAULT 0,
  lastuid    INTEGER NOT NULL DEFAULT 0,
  lastpid    INTEGER NOT NULL DEFAULT 0,
  readp      INTEGER NOT NULL DEFAULT 0,
  hlight     TEXT NOT NULL DEFAULT '',
  hlight_bold INTEGER NOT NULL DEFAULT 0,
  digest     INTEGER NOT NULL DEFAULT 0,
  top        INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_threads_fid_last_date ON threads (fid, last_date DESC);
CREATE INDEX IF NOT EXISTS idx_threads_top_last_date ON threads (top DESC, last_date DESC);

-- 帖子（message 存原文，渲染在读取时进行）
CREATE TABLE IF NOT EXISTS posts (
  pid        INTEGER PRIMARY KEY,
  tid        INTEGER NOT NULL,
  uid        INTEGER NOT NULL,
  isfirst    INTEGER NOT NULL DEFAULT 0,
  create_date INTEGER NOT NULL DEFAULT 0,
  userip     INTEGER NOT NULL DEFAULT 0,
  images     INTEGER NOT NULL DEFAULT 0,
  files      INTEGER NOT NULL DEFAULT 0,
  doctype    INTEGER NOT NULL DEFAULT 0,
  quotepid   INTEGER NOT NULL DEFAULT 0,
  message    TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_posts_tid_pid ON posts (tid, pid);

-- 附件。文件本体不进库，只存 /upload/... 路径信息。
CREATE TABLE IF NOT EXISTS attaches (
  aid         INTEGER PRIMARY KEY,
  tid         INTEGER NOT NULL DEFAULT 0,
  pid         INTEGER NOT NULL DEFAULT 0,
  uid         INTEGER NOT NULL DEFAULT 0,
  filesize    INTEGER NOT NULL DEFAULT 0,
  width       INTEGER NOT NULL DEFAULT 0,
  height      INTEGER NOT NULL DEFAULT 0,
  filename    TEXT NOT NULL DEFAULT '',
  orgfilename TEXT NOT NULL DEFAULT '',
  filetype    TEXT NOT NULL DEFAULT '',
  create_date INTEGER NOT NULL DEFAULT 0,
  comment     TEXT NOT NULL DEFAULT '',
  downloads   INTEGER NOT NULL DEFAULT 0,
  credits     INTEGER NOT NULL DEFAULT 0,
  golds       INTEGER NOT NULL DEFAULT 0,
  rmbs        INTEGER NOT NULL DEFAULT 0,
  isimage     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_attaches_pid ON attaches (pid);

-- 标签
CREATE TABLE IF NOT EXISTS tags (
  tagid        INTEGER PRIMARY KEY,
  name         TEXT NOT NULL DEFAULT '',
  fid          INTEGER NOT NULL DEFAULT 0,
  rank         INTEGER NOT NULL DEFAULT 0,
  visible      INTEGER NOT NULL DEFAULT 1,
  style        TEXT NOT NULL DEFAULT '',
  tag_cate     INTEGER NOT NULL DEFAULT 0,
  count        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tag_cates (
  cate_id INTEGER PRIMARY KEY,
  name    TEXT NOT NULL DEFAULT '',
  sort    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS thread_tags (
  tid   INTEGER NOT NULL,
  tagid INTEGER NOT NULL,
  PRIMARY KEY (tid, tagid)
);

-- 友链
CREATE TABLE IF NOT EXISTS friendlinks (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  create_date INTEGER NOT NULL DEFAULT 0
);

-- 顶部导航 / 首页图标墙分区
CREATE TABLE IF NOT EXISTS link_groups (
  id    INTEGER PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  sort  INTEGER NOT NULL DEFAULT 0
);

-- 统一链接表：slot = header | home_panel
CREATE TABLE IF NOT EXISTS links (
  id          INTEGER PRIMARY KEY,
  slot        TEXT NOT NULL DEFAULT 'home_panel',
  group_id    INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  clicks      INTEGER NOT NULL DEFAULT 0,
  target      TEXT NOT NULL DEFAULT '_blank',
  visible     INTEGER NOT NULL DEFAULT 1,
  create_date INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_links_slot_group_sort ON links (slot, group_id, sort);

-- 设置中心（敏感项不入库明文，只存空槽）
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- 首页轮播图（v1.0.14）
CREATE TABLE IF NOT EXISTS carousels (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1,
  create_date INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_carousels_sort ON carousels (visible, sort DESC, id ASC);

-- 站点横幅：首页顶部 / 各版块顶部（v1.0.14，从 forums 列迁出统一管理）
CREATE TABLE IF NOT EXISTS banners (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'home',
  fid         INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL DEFAULT '',
  url         TEXT NOT NULL DEFAULT '',
  height      INTEGER NOT NULL DEFAULT 0,
  sort        INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1,
  create_date INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_banners_kind ON banners (kind, fid, visible, sort DESC, id ASC);
