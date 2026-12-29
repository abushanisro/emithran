FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY . .
RUN npm run build:release && npm prune --omit=dev --legacy-peer-deps

FROM build AS sourcemaps-build
RUN npm ci --legacy-peer-deps --no-audit --no-fund && npx @nestjs/cli build -p tsconfig.build.json \
    && cd dist && find . -name '*.js.map' -exec sh -c 'mkdir -p "/maps/$(dirname "$1")" && cp "$1" "/maps/$1"' _ {} \;

FROM scratch AS sourcemaps
COPY --from=sourcemaps-build /maps /

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime-base
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
RUN apk add --no-cache dumb-init

FROM runtime-base AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./
RUN mkdir -p /app/logs && chown node:node /app/logs
USER node
EXPOSE 4000
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
