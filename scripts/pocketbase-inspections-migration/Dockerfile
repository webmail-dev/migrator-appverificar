FROM node:22-bookworm-slim

WORKDIR /app

ENV PANEL_HOST=0.0.0.0
ENV PANEL_PORT=5177

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --include=dev

COPY src ./src
COPY dashboard ./dashboard
COPY panel-server.mjs ./
COPY README.md ./
COPY MIGRATION_STATUS.json ./

RUN npm run build \
  && mkdir -p migration-output tmp-files .local-pocketbase-test

ENV NODE_ENV=production

EXPOSE 5177

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PANEL_PORT || 5177) + '/api/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
