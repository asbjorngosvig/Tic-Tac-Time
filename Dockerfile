# Tic Tac Time: build with pnpm, run the self-contained `release/` folder on a small Node image.
#   docker build -t tic-tac-time .
#   docker run -d --name ttt -p 3000:3000 -v ttt-data:/data --restart unless-stopped tic-tac-time
# Run exactly ONE container: games live in the server's memory. See DEPLOY.md.

# ---- build ----
FROM node:22-alpine AS build
WORKDIR /src
# pnpm via npm (not corepack), matching `packageManager` in package.json.
RUN npm install -g pnpm@10.34.9
# Install with only the manifests first, so this layer is cached until dependencies change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm release

# ---- run ----
FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    TTT_DB_PATH=/data/ttt.sqlite \
    TTT_BACKUP_DIR=/data/backups
WORKDIR /app
# The release bundles every dependency: no install step, no node_modules.
COPY --from=build --chown=node:node /src/release/ ./
# Persistent data (the SQLite database with accounts and ratings) lives in a volume, outside the app folder.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Exec form: node is PID 1 and receives SIGTERM directly, so `docker stop` shuts down cleanly.
CMD ["node", "app.js"]
