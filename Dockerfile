FROM node:20-alpine as base

WORKDIR /app

# esbuild (used by tsx) needs glibc compatibility on Alpine
RUN apk add --no-cache libc6-compat openssl

COPY package*.json ./

RUN npm install

COPY . .

ENV NODE_ENV=production

RUN chmod +x docker-entrypoint.sh

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["npm", "run", "multi-server", "--", "--workers", "1"]
