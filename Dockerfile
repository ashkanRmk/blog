FROM docker.arvancloud.ir/node:20-bookworm-slim AS builder

WORKDIR /app

RUN corepack enable

ARG PUBLIC_SUPABASE_URL
ARG PUBLIC_SUPABASE_ANON_KEY

ENV PUBLIC_SUPABASE_URL=$PUBLIC_SUPABASE_URL
ENV PUBLIC_SUPABASE_ANON_KEY=$PUBLIC_SUPABASE_ANON_KEY

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

FROM docker.arvancloud.ir/node:20-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
# The Astro node adapter defaults to 127.0.0.1:4321; the image exposes 80.
ENV HOST=0.0.0.0
ENV PORT=80

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

EXPOSE 80

CMD ["node", "./dist/server/entry.mjs"]
