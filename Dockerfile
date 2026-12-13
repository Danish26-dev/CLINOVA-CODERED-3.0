# =====================================================================
# CLINOVA — single-service production image
#
# One container serves both the built React frontend (static files) and
# the Express + Socket.IO backend (REST API, Vapi webhook, realtime
# events) from the same origin, so Cloud Run only needs one service and
# the frontend/backend never disagree about CORS or WebSocket origins.
# =====================================================================

# ---- Stage 1: build the frontend ----
FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# server/ has its own package.json; excluded from this stage's build context
# concerns, but tsc/vite only look at the frontend's own src/.
RUN npm run build

# ---- Stage 2: build the backend ----
FROM node:22-alpine AS backend-build
WORKDIR /app/server
COPY server/package.json server/package-lock.json* ./
RUN npm install
COPY server/ .
RUN npm run build

# ---- Stage 3: production runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app

# Install only the backend's production dependencies.
COPY server/package.json server/package-lock.json* ./
RUN npm install --omit=dev

# Compiled backend.
COPY --from=backend-build /app/server/dist ./dist

# Built frontend static assets, served from ../public relative to dist/index.js
# (i.e. /app/public), matching server/src/index.ts's FRONTEND_DIST path.
COPY --from=frontend-build /app/frontend/dist ./public

# Run as a non-root user.
RUN addgroup -S clinova && adduser -S clinova -G clinova
USER clinova

# Cloud Run sets PORT at runtime; the app reads it via process.env.PORT and
# binds 0.0.0.0. EXPOSE here is documentation only, not a hard requirement.
EXPOSE 8080

CMD ["node", "dist/index.js"]
