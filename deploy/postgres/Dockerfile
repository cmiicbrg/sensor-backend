# The PostgreSQL of the deployment: the official image, unchanged. It is
# published and signed together with the app, so a host gets both from one
# place, and the tests run on the same version. A new major version needs a
# dump and a restore of the data (deploy/README.md).
FROM docker.io/library/postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
LABEL org.opencontainers.image.source=https://github.com/cmiicbrg/sensor-backend
