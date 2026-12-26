# Web app and admin dashboard. The addresses are built in, so give them here:
#   docker build -f deploy/web.Dockerfile --build-arg NEXT_PUBLIC_BACKEND_URL=https://api.example.in -t chat-web .
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN npm i -g pnpm@10.0.0
COPY . .
ARG NEXT_PUBLIC_BACKEND_URL
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY=
ARG NEXT_PUBLIC_MEDIA_ORIGIN=
ARG NEXT_PUBLIC_TERMS_URL=
ARG NEXT_PUBLIC_PRIVACY_URL=
ENV NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_BACKEND_URL" || (echo "Set NEXT_PUBLIC_BACKEND_URL" && exit 1)
RUN pnpm install --frozen-lockfile --filter @wpt/web... && pnpm --filter @wpt/web build

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["node", "../../node_modules/next/dist/bin/next", "start", "-p", "3000"]
