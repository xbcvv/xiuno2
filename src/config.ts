/**
 * 运行期配置。
 *
 * 铁律 T4：代码里不得出现硬编码的绝对数据路径，一律通过本模块读取。
 * 全部取值来自环境变量；默认值只写相对/约定的目录名，不写具体主机路径。
 */

/** 论坛默认端口 */
export const DEFAULT_PORT = 40034;

/** 数据库 schema 版本（与 `schema_meta` 中 `version` 对应） */
export const SCHEMA_VERSION = 1;

export interface AppConfig {
  /** HTTP 监听端口 */
  readonly port: number;
  /** 运行期数据根目录（`xiuno2.db` + `media/` + `upload/`） */
  readonly dataDir: string;
  /** 站点媒体根目录（运营图：图标墙 / 轮播 / 横幅 / 站点图），默认 `<dataDir>/media` */
  readonly mediaDir: string;
  /** SQLite 数据库文件路径 */
  readonly dbPath: string;
  /** 运行环境：development / production / test */
  readonly nodeEnv: string;
  /** 是否生产环境 */
  readonly isProduction: boolean;
}

function readEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 解析端口；非法值直接抛错，避免带着错误配置起服务 */
function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`配置错误：PORT 必须是 1-65535 的整数，实际为 "${raw}"`);
  }
  return port;
}

export interface LoadConfigOverrides {
  /** 覆盖 DATA_DIR（测试用；优先级高于环境变量） */
  dataDir?: string | undefined;
  /** 覆盖 MEDIA_DIR（测试用；优先级高于环境变量） */
  mediaDir?: string | undefined;
  /** 覆盖 DB_PATH（测试用；优先级高于环境变量） */
  dbPath?: string | undefined;
}

/**
 * 从环境变量装载配置。
 *
 * @param env 环境变量表，默认 `process.env`；测试时传自定义对象
 * @param overrides 显式覆盖项（测试用）
 * @throws 当 DATA_DIR/DB_PATH 无法确定时抛出清晰错误
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: LoadConfigOverrides = {},
): AppConfig {
  const port = parsePort(readEnv(env, 'PORT'));

  const dataDir = overrides.dataDir ?? readEnv(env, 'DATA_DIR') ?? '/data/xiuno2';
  if (dataDir === '') {
    throw new Error('配置错误：DATA_DIR 为空，无法确定运行期数据目录');
  }

  const mediaRaw = overrides.mediaDir ?? readEnv(env, 'MEDIA_DIR') ?? `${dataDir}/media`;
  const mediaDir = mediaRaw.replace(/\/+$/, '');
  if (mediaDir === '') {
    throw new Error('配置错误：MEDIA_DIR 为空，无法确定站点媒体目录');
  }
  const dbPath = overrides.dbPath ?? readEnv(env, 'DB_PATH') ?? `${dataDir}/xiuno2.db`;
  if (dbPath === '') {
    throw new Error('配置错误：DB_PATH 为空，无法确定数据库路径');
  }

  const nodeEnv = readEnv(env, 'NODE_ENV') ?? 'development';

  return Object.freeze({
    port,
    dataDir,
    mediaDir,
    dbPath,
    nodeEnv,
    isProduction: nodeEnv === 'production',
  });
}

/** 默认配置（进程级单例；测试若要隔离请直接调用 `loadConfig`） */
export const config: AppConfig = loadConfig();
