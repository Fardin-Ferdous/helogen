# syntax=docker/dockerfile:1
# Multi-stage, non-root, minimal runtime. Pin the base image by digest in CI (Dependabot keeps it current).
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /repo
COPY package.json package-lock.json .npmrc ./
# npm ci checks every workspace listed in package-lock.json, so both apps' package.json are copied
COPY apps/client-app/package.json apps/client-app/
COPY apps/admin-app/package.json apps/admin-app/
COPY packages/ packages/
RUN npm ci --workspace @helogen/admin-app --include-workspace-root

FROM deps AS build
COPY apps/admin-app/ apps/admin-app/
COPY tsconfig.base.json ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @helogen/admin-app

FROM ${NODE_IMAGE} AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
RUN addgroup -S app -g 10001 && adduser -S app -u 10001 -G app \
 && apk upgrade --no-cache && rm -rf /var/cache/apk/*
COPY --from=build --chown=app:app /repo/apps/admin-app/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/admin-app/.next/static ./apps/admin-app/.next/static
# Logos, crypto icons and flags: the standalone server does not include public/, so it is copied next to server.js.
COPY --from=build --chown=app:app /repo/apps/admin-app/public ./apps/admin-app/public
USER 10001:10001
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:3100/api/health || exit 1
CMD ["node", "apps/admin-app/server.js"]
