# M-ID auth server (Fastify) — built from the repo root context.
#   docker build -f apps/auth-server/Dockerfile -t m-id-server .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/auth-server/package.json apps/auth-server/
RUN npm ci -w @mask-id/server --include-workspace-root=false --ignore-scripts=false \
    || npm install -w @mask-id/server
COPY apps/auth-server ./apps/auth-server
RUN npm run build -w @mask-id/server

FROM node:22-alpine AS run
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/auth-server/package.json apps/auth-server/
RUN npm ci --omit=dev -w @mask-id/server --ignore-scripts=false \
    || npm install --omit=dev -w @mask-id/server
COPY --from=build /repo/apps/auth-server/dist ./apps/auth-server/dist
COPY --from=build /repo/apps/auth-server/src/migrations ./apps/auth-server/src/migrations
WORKDIR /app/apps/auth-server
EXPOSE 4000
CMD ["node", "dist/index.js"]
