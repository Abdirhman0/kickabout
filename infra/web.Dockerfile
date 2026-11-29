FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@11.10.0 --activate
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --network-concurrency 8 --fetch-retries 6 --fetch-retry-mintimeout 20000
ARG VITE_DEV_TOOLS=true
ARG VITE_API_BASE=/api
ARG VITE_WS_URL=/ws
ARG VITE_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron
ARG VITE_CESIUM_ION_TOKEN=
ENV VITE_DEV_TOOLS=$VITE_DEV_TOOLS VITE_API_BASE=$VITE_API_BASE VITE_WS_URL=$VITE_WS_URL VITE_MAP_STYLE_URL=$VITE_MAP_STYLE_URL VITE_CESIUM_ION_TOKEN=$VITE_CESIUM_ION_TOKEN
RUN pnpm --filter @pw/web build

FROM nginx:1.27-alpine
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
