/**
 * 构建产物路径门禁：`npm run build` 必须产出 `dist/src/server.js`。
 *
 * 背景：v1.0.31 从 tsconfig.build.json 的 include 里移除 migrate 后，
 * tsc 推断的 rootDir 从项目根变成 `src/`，产物被拍平成 `dist/server.js`，
 * 而 Dockerfile 的 CMD 与 README 都写的是 `dist/src/server.js` —— 镜像能 build
 * 成功、容器一起就 MODULE_NOT_FOUND。只有真跑一次 tsc 编译才能抓住这类漂移。
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

describe('v1.0.31 · 构建产物路径', () => {
  it('tsconfig.build.json 固定 rootDir=.，tsc 产出 dist/src/server.js 而非拍平的 dist/server.js', () => {
    const cfg = JSON.parse(readFileSync(join(root, 'tsconfig.build.json'), 'utf8')) as {
      compilerOptions: { rootDir?: string; outDir?: string };
    };
    expect(cfg.compilerOptions.rootDir).toBe('.');
    expect(cfg.compilerOptions.outDir).toBe('dist');

    const out = mkdtempSync(join(tmpdir(), 'xiuno2-build-layout-'));
    try {
      execFileSync(
        process.execPath,
        [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json', '--outDir', out],
        { cwd: root, stdio: 'pipe' },
      );
      expect(existsSync(join(out, 'src', 'server.js'))).toBe(true);
      expect(existsSync(join(out, 'server.js'))).toBe(false);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('Dockerfile 的 CMD 与 README 指向同一个入口 dist/src/server.js', () => {
    const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    expect(dockerfile).toContain('"dist/src/server.js"');
    expect(readme).toContain('node dist/src/server.js');
  });
});
