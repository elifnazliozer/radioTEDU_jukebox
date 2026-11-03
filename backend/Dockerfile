FROM node:22-alpine AS dependencies
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package*.json tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY scripts ./scripts
COPY src ./src
RUN DATABASE_URL=postgresql://radiotedu:radiotedu_local@localhost:5432/radiotedu npm run build

FROM node:22-alpine AS production-dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# ffprobe (from ffmpeg) inspects uploaded audio
RUN apk upgrade --no-cache && apk add --no-cache ffmpeg
COPY package*.json ./
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
# npm/yarn are only needed to install; drop them so their bundled deps don't ship
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
     /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg /root/.npm

# Run as the unprivileged user shipped with the node image. Uploads must stay writable both at the
# default ./uploads and at /data/uploads, where docker-compose mounts its volume.
RUN mkdir -p uploads /data/uploads && chown -R node:node uploads /data/uploads
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/server.js"]
