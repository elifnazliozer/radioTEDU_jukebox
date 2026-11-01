FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app

# Install FFmpeg for audio processing
RUN apk upgrade --no-cache && apk add --no-cache ffmpeg

COPY --from=builder /app/package*.json ./
# npm/yarn are only needed to install; drop them so their bundled deps don't ship
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
     /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg /root/.npm

COPY --from=builder /app/dist ./dist

# Run as the unprivileged user shipped with the node image; uploads must stay writable
RUN mkdir -p uploads/avatars uploads/songs && chown -R node:node uploads
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "dist/server.js"]
