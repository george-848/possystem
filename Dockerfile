# syntax=docker/dockerfile:1.7
# Production Multi-Stage Container for Google Cloud Run (Express + Vite SPA + Firebase Admin)

# ---------- Stage 1: Dependencies ----------
FROM node:22-alpine AS deps
WORKDIR /app

COPY package*.json ./
# Supports both lockfile-based installs (npm ci) and repos currently tracking bun.lock
RUN --mount=type=cache,target=/root/.npm \
    if [ -f package-lock.json ]; then \
      npm ci --no-audit --no-fund; \
    else \
      npm install --no-audit --no-fund; \
    fi

# ---------- Stage 2: Build Frontend (Vite) & Server Bundle (esbuild) ----------
FROM node:22-alpine AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Vite bakes VITE_* settings into the static bundle at build time
ARG VITE_DEPLOYMENT_MODE=shared
ARG VITE_DEDICATED_TENANT_ID=""
ARG VITE_APP_BRAND_NAME="Multi-Branch POS System"

ENV VITE_DEPLOYMENT_MODE=$VITE_DEPLOYMENT_MODE \
    VITE_DEDICATED_TENANT_ID=$VITE_DEDICATED_TENANT_ID \
    VITE_APP_BRAND_NAME=$VITE_APP_BRAND_NAME \
    NODE_ENV=production

RUN npm run build

# ---------- Stage 3: Production Dependencies Only ----------
FROM node:22-alpine AS prod-deps
WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    if [ -f package-lock.json ]; then \
      npm ci --omit=dev --no-audit --no-fund; \
    else \
      npm install --omit=dev --no-audit --no-fund; \
    fi

# ---------- Stage 4: Minimal Non-Root Cloud Run Runtime ----------
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    FIREBASE_PROJECT_ID="" \
    FIRESTORE_DATABASE_ID=""

# Copy production dependencies, compiled assets, server bundle, and Firebase config
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node --from=builder /app/server.js ./server.js
COPY --chown=node:node --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const p=process.env.PORT||3000;fetch('http://127.0.0.1:'+p+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Exec form ensures SIGTERM reaches Node directly on Cloud Run scale-down/redeploy
CMD ["node", "server.js"]
