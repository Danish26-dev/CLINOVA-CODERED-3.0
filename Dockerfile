# =====================================================================
# CLINOVA — single-service production image
#
# One container serves both the built React frontend (frontend/) and the
# Express + Socket.IO backend (backend/: REST API, Vapi webhook, realtime
# events) from the same origin, so Cloud Run only needs one service and
# the frontend/backend never disagree about CORS or WebSocket origins.
#
# No credentials are baked in: Firestore and Vertex AI use the Cloud Run
# runtime service account (Application Default Credentials), and secrets
# are injected at deploy time from Secret Manager.
# =====================================================================

# ---- Stage 1: build the frontend ----
FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
# Public base URL of the separate spatial service, used by Spatial Studio in
# the browser. This is an address, not a credential: Studio operators enter
# their own key, and SPATIAL_SERVICE_KEY (NAVIX) is backend-only and must
# never be given a VITE_ name.
ARG VITE_SPATIAL_API_URL=https://clinova-spatial-service-501587788016.asia-south1.run.app
ENV VITE_SPATIAL_API_URL=$VITE_SPATIAL_API_URL
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

# ---- Stage 2: build the backend ----
FROM node:22-alpine AS backend-build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ .
RUN npm run build

# ---- Stage 3: production runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Backend production dependencies only.
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

# Compiled backend.
COPY --from=backend-build /app/backend/dist ./dist

# Built frontend, served from ../public relative to dist/index.js
# (i.e. /app/public), matching backend/src/index.ts's FRONTEND_DIST path.
COPY --from=frontend-build /app/frontend/dist ./public

# Run as a non-root user.
RUN addgroup -S clinova && adduser -S clinova -G clinova
USER clinova

# Cloud Run sets PORT at runtime; the app reads process.env.PORT and binds 0.0.0.0.
EXPOSE 8080

CMD ["node", "dist/index.js"]
