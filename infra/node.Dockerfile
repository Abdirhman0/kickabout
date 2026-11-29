# Generic image for every TS service. Build with: --build-arg APP=apps/api
FROM node:22-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@11.10.0 --activate && apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --network-concurrency 8 --fetch-retries 6 --fetch-retry-mintimeout 20000
ARG APP
ENV APP=${APP}
WORKDIR /repo/${APP}
CMD ["pnpm", "start"]
