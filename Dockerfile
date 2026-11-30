FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# Build identity baked in at build time (release builds pass
# --build-arg APP_VERSION=vX.Y.Z --build-arg APP_COMMIT=<sha>); a plain
# local build reports the dev defaults.
ARG APP_VERSION=0.0.0-dev
ARG APP_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} APP_COMMIT=${APP_COMMIT}
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY web ./web
COPY web-poster ./web-poster
# OFL Noto Sans TC static instances for the poster compose node (resvg).
COPY fonts ./fonts
# Poster format layout data (canvas, boxes, margins, sizes) for the compose node.
COPY formats ./formats
COPY templates ./templates
# Guide data: expert sections (script-copied text) for the copy engine, and picture guide data (realism, edit and provider rules) for the image prompts and adapters.
COPY guides ./guides
ENTRYPOINT ["node"]
CMD ["dist/server.js"]
