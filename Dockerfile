FROM node:22-alpine AS base
WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN npm install --omit=dev=false && npm cache clean --force

COPY tsconfig.json server.ts ./
COPY src ./src
COPY public ./public
COPY demo ./demo

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000
CMD ["npm", "start"]
