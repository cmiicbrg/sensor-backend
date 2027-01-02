# The PostgreSQL of the deployment: the official image, unchanged. It is
# published and signed together with the app, so a host gets both from one
# place, and the tests run on the same version. A new major version needs a
# dump and a restore of the data (deploy/README.md).
FROM docker.io/library/postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
LABEL org.opencontainers.image.source=https://github.com/cmiicbrg/sensor-backend
