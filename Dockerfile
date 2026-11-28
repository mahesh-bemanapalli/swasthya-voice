# Swasthya Voice app image: builds the React web app and the Node gateway, then serves both from one container.
FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY shared/ /app/shared/
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS gateway
WORKDIR /app/gateway
COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY shared/ /app/shared/
COPY gateway/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 WEB_DIST=/app/web/dist
WORKDIR /app/gateway
COPY --from=gateway /app/gateway/node_modules ./node_modules
COPY --from=gateway /app/gateway/dist ./dist
COPY --from=gateway /app/gateway/package.json ./
COPY --from=web /app/web/dist /app/web/dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/api/health || exit 1
CMD ["node", "dist/gateway/src/index.js"]
