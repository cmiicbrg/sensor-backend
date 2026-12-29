FROM docker.io/library/node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --no-audit
COPY firmware.json ./
COPY src/fetch-firmware.ts src/firmware.ts src/
RUN node src/fetch-firmware.ts

FROM docker.io/library/node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
LABEL org.opencontainers.image.source=https://github.com/cmiicbrg/sensor-backend
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/firmware firmware
# Node needs package.json to read the .ts files as modules
COPY package.json ./
COPY migrations migrations
COPY src src

# Set by the release, reported by /api/health
ARG APP_VERSION=
ARG GIT_SHA=
ENV NODE_ENV=production HOST=0.0.0.0 APP_VERSION=${APP_VERSION} GIT_SHA=${GIT_SHA}

# A fixed number, so that a host can give the secret files to this user
USER 10001:10001
EXPOSE 3000
CMD ["node", "src/server.ts"]
