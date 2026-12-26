FROM node:22-slim AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && rm -rf .next/cache .next/dev

FROM base AS deps
RUN pnpm install --frozen-lockfile --prod

# One image for the web server, the worker and the migration. They share all their code.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production REQUIRE_PASSWORD=true
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/.next .next
COPY package.json tsconfig.json next.config.ts mcp.json ./
COPY public public
COPY drizzle drizzle
COPY mcp-servers mcp-servers
COPY src src
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
