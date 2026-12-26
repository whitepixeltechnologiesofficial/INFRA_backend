# Backend for our own server. Build from the repository root:
#   docker build -f deploy/backend.Dockerfile -t chat-backend .
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN npm i -g pnpm@10.0.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @wpt/backend... && pnpm --filter @wpt/backend build \
 && pnpm install --frozen-lockfile --prod --filter @wpt/backend... --config.confirmModulesPurge=false

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data/media && chown node:node /data/media
USER node
WORKDIR /app/apps/backend
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/index.js"]
