# xiuno2 运行镜像（单容器单进程）
# 阶段 1：builder —— 装依赖、编译 TypeScript、裁掉 devDependencies
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# better-sqlite3 在 node:24-bookworm-slim 上没有预编译包，需 node-gyp 现编：
# python3 + make + g++ 只装在 builder 阶段，运行镜像保持无编译器。
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# 先只拷清单，最大化层缓存
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev

# 阶段 2：runner —— 仅运行期所需（直接复用 builder 的生产依赖，不再跑 npm）
FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY public ./public
COPY src/schema.sql ./schema.sql

# 非 root 用户运行；数据目录由挂载提供
RUN groupadd --system --gid 10001 xiuno2 \
 && useradd --system --uid 10001 --gid xiuno2 --home-dir /app --shell /usr/sbin/nologin xiuno2 \
 && mkdir -p /data/xiuno2 \
 && chown -R xiuno2:xiuno2 /app /data/xiuno2
USER xiuno2

ENV PORT=3000 \
    DATA_DIR=/data/xiuno2

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/src/server.js"]
