#!/usr/bin/env bash
# Starts an empty PostgreSQL for development and the tests, with the image of
# the deployment. It keeps its data in memory: run this again for a new one.
set -euo pipefail

name=sensor-backend-dev-db
image="$(awk '$1 == "FROM" { print $2 }' "$(dirname "$0")/../deploy/postgres/Dockerfile")"

docker rm --force "$name" >/dev/null 2>&1 || true
docker run --detach --name "$name" --publish 127.0.0.1:5434:5432 --tmpfs /var/lib/postgresql \
  --env POSTGRES_PASSWORD=dev "$image" >/dev/null

# Over TCP: while it sets itself up, the image runs a server without it
for _ in $(seq 60); do
  if docker exec "$name" pg_isready --quiet --host 127.0.0.1; then
    echo "PostgreSQL is ready: postgres://postgres:dev@127.0.0.1:5434/postgres"
    exit 0
  fi
  sleep 1
done
docker logs "$name" >&2
echo "PostgreSQL did not start" >&2
exit 1
