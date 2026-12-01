# ─────────────────────────────────────────────────────────────────────────────
# Backend image — two stages ("multi-stage build")
#
# Stage 1 (build): has everything needed to COMPILE the TypeScript.
# Stage 2 (runtime): has only what is needed to RUN the compiled JavaScript.
# Only stage 2 becomes the final image, so the compiler, dev tools and source
# code never ship to the server. Smaller image, smaller attack surface.
# ─────────────────────────────────────────────────────────────────────────────

# ---------- Stage 1: build ----------
# "slim" = Debian-based Node image. We avoid "alpine" because argon2 (password
# hashing) is a native module and ships prebuilt binaries for Debian/glibc.
FROM node:26-slim AS build
WORKDIR /app

# mongodb-memory-server (a test-only dev dependency) would download a MongoDB
# binary during install. We don't run tests in this image, so skip it.
ENV MONGOMS_DISABLE_POSTINSTALL=1

# Copy ONLY the package files first, then install.
# Docker caches each step ("layer"). If package*.json hasn't changed, Docker
# reuses the cached `npm ci` result and skips the slow install on rebuilds.
COPY package.json package-lock.json ./
RUN npm ci

# Now copy the source and compile TypeScript -> dist/
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---------- Stage 2: runtime ----------
FROM node:26-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Install ONLY production dependencies (no typescript, vitest, prettier, ...)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Take the compiled output from stage 1
COPY --from=build /app/dist ./dist

# Don't run as root inside the container: if the app is ever exploited, the
# attacker gets an unprivileged user instead of root. The "node" user is
# built into the official Node image.
USER node

# Documentation only: the app listens on this port (set by PORT, default 3000)
EXPOSE 3000

# Docker marks the container "healthy" only if this succeeds. Other services
# (and you, via `docker compose ps`) can rely on it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
