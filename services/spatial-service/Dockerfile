# CLINOVA Spatial Service: standalone Cloud Run image.
# No credentials are baked in. Firestore and Cloud Storage use Application Default
# Credentials (the Cloud Run runtime service account). Build context: this directory.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN addgroup -S spatial && adduser -S spatial -G spatial
USER spatial
EXPOSE 8080
# Cloud Run sends SIGTERM; the app closes the server gracefully (see src/index.ts).
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -qO- "http://127.0.0.1:${PORT:-8080}/health" || exit 1
CMD ["node", "dist/index.js"]
