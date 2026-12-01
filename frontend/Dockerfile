# ─────────────────────────────────────────────────────────────────────────────
# Frontend image — two stages
#
# Stage 1: Node builds the React app into plain static files (HTML/CSS/JS).
# Stage 2: nginx (a tiny web server) serves those files and forwards /api and
#          /socket.io to the backend. Node is NOT needed at runtime for a
#          static site, so it is left behind in stage 1.
# ─────────────────────────────────────────────────────────────────────────────

# ---------- Stage 1: build ----------
FROM node:26-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Leave empty so the browser calls the SAME origin it loaded the page from
# (/api/... and /socket.io/...). nginx forwards those to the backend.
# Vite bakes this value into the JS at build time, which is why it's a build ARG.
ARG VITE_API_URL=
ENV VITE_API_URL=$VITE_API_URL

# Runs: tailwind -> tsc -> vite build  (output goes to /app/dist)
RUN npm run build

# ---------- Stage 2: serve ----------
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
