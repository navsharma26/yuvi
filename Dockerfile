# Strictly pinned Node.js 22 LTS Alpine image (includes built-in node:sqlite)
FROM node:22.19.0-alpine

WORKDIR /app

# Strict dependency pinning via package-lock.json
COPY package.json package-lock.json .npmrc ./
RUN npm ci

# Copy application source, schemas, and tests
COPY tsconfig.json tsconfig.server.json vite.config.ts tailwind.config.js postcss.config.js index.html ./
COPY db ./db
COPY src ./src
COPY tests ./tests

# Compile TypeScript backend + Vite React frontend and verify all invariants at build time
RUN npm run build && npm test

ENV NODE_ENV=production
ENV PORT=3001
ENV SQLITE_DB_PATH=/app/data/yubi-audit.db

RUN mkdir -p /app/data
EXPOSE 3001

# One-command container startup: verifies 20k sample benchmark then starts Express + Socket.io + UI
CMD ["sh", "-c", "node dist/benchmark/runBenchmark.js --quick && node dist/server/index.js"]
