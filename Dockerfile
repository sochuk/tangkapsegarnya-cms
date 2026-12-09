FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=4000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY defaults.json defaults-tebas.json server.js db.js ./
COPY public ./public
COPY seed ./seed
# generated admin password (and the old SQLite cms.db, kept as a backup after the move to PostgreSQL) live here (volume)
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=2s CMD wget -qO- http://127.0.0.1:4000/healthz || exit 1
CMD ["node", "server.js"]
