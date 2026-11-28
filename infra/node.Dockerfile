# Generic image for every TS service. Build with: --build-arg APP=apps/api
FROM node:22-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@11.10.0 --activate && apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
ARG APP
ENV APP=${APP}
WORKDIR /repo/${APP}
CMD ["pnpm", "start"]
