FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/newproviders/package.json ./packages/newproviders/package.json
COPY packages/newproviders/lib ./packages/newproviders/lib
RUN npm ci --omit=dev && npx playwright install --with-deps chromium

COPY providers ./providers
COPY server ./server

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

CMD ["node", "server/index.mjs"]
