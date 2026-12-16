FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY data/sites.seed.json ./data/sites.seed.json
# Accounts, profiles, apply queues and the job-site DB live on a volume so they survive upgrades.
RUN mkdir -p /db && chown node:node /db
VOLUME /db
ENV NODE_ENV=production PORT=3000 SITES_DB=/db/sites.json DATA_DIR=/db
EXPOSE 3000
USER node
HEALTHCHECK CMD wget -qO- http://localhost:3000/api/health || exit 1
CMD ["node", "src/server.js"]
