#!/usr/bin/env bash
# Builds both images and runs them the way deploy/quadlet does: without
# rights, on a read-only file system, the passwords in files. CI runs this
# for every pull request, and a release publishes the images tested here.
set -euo pipefail
cd "$(dirname "$0")/.."

version="${APP_VERSION:-local}"
sha="${GIT_SHA:-unknown}"
name=sensor-backend-smoke
secrets="$(mktemp -d)"

cleanup() {
  docker rm --force "$name-app" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name-internal" "$name-web" >/dev/null 2>&1 || true
  rm -rf "$secrets"
}
trap cleanup EXIT

fail() {
  docker logs "$name-app" >&2 || true
  echo "Smoke test failed: $1" >&2
  exit 1
}

# One plain image each, without an attestation beside it: that is what gets
# signed, and podman checks the signature of exactly this
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
docker build --quiet --tag sensor-backend-postgres:local deploy/postgres &
docker build --quiet --tag sensor-backend:local --build-arg APP_VERSION="$version" --build-arg GIT_SHA="$sha" .
wait $!

printf 'owner' > "$secrets/owner-password"
printf 'p@ss:w/rd%%' > "$secrets/server-password"
chmod -R a+rX "$secrets"

# As in deploy/quadlet: the database has no way out, the app has a second
# network to publish its port
docker network create --internal "$name-internal" >/dev/null
docker network create "$name-web" >/dev/null
docker run --detach --name "$name-db" --network "$name-internal" --tmpfs /var/lib/postgresql \
  --env POSTGRES_DB=sensor_backend --env POSTGRES_PASSWORD_FILE=/run/secrets/owner-password \
  --volume "$secrets/owner-password:/run/secrets/owner-password:ro" \
  sensor-backend-postgres:local >/dev/null

for _ in $(seq 60); do
  if docker exec "$name-db" pg_isready --quiet --host 127.0.0.1 --dbname sensor_backend; then break; fi
  sleep 1
done

confined=(--network "$name-internal" --read-only --cap-drop ALL --security-opt no-new-privileges)
server=(
  --env DATABASE_URL="postgres://sensor_backend_server@$name-db:5432/sensor_backend"
  --env DATABASE_PASSWORD_FILE=/run/secrets/server-password
  --volume "$secrets/server-password:/run/secrets/server-password:ro"
)
migrate() {
  docker run --rm "${confined[@]}" "${server[@]}" \
    --env MIGRATION_DATABASE_URL="postgres://postgres@$name-db:5432/sensor_backend" \
    --env MIGRATION_DATABASE_PASSWORD_FILE=/run/secrets/owner-password \
    --volume "$secrets/owner-password:/run/secrets/owner-password:ro" \
    sensor-backend:local node src/migrate.ts
}
migrate
migrate | grep -q 'No migrations to apply' || fail 'a second run of the migrations was not a no-op'

docker run --detach --name "$name-app" --network "$name-web" "${confined[@]}" "${server[@]}" --publish 127.0.0.1::3000 sensor-backend:local >/dev/null
address="$(docker port "$name-app" 3000)"
for _ in $(seq 30); do
  if health="$(curl --silent --fail "http://$address/api/health")"; then break; fi
  sleep 1
done
expected="{\"status\":\"ok\",\"db\":\"up\",\"version\":\"$version\",\"gitSha\":\"$sha\"}"
[ "${health:-}" = "$expected" ] || fail "the health check says '${health:-}' instead of '$expected'"

user="$(docker exec "$name-app" id -u)"
[ "$user" = 10001 ] || fail "the app runs as user $user instead of 10001"

# A device registers, an operator approves it, and its reading is stored
key="$(printf '%064d' 1)"
code="$(printf '%s' "$key" | sha256sum | cut -c 1-8)"
post() {
  status="$(curl --silent --output /dev/null --write-out '%{http_code}' --header "Authorization: Bearer $key" --json "$2" "http://$address/api/v1/$1")"
  [ "$status" = "$3" ] || fail "POST $1 answers $status instead of $3"
}
post devices '{"type":"co2-ampel","serial":"1"}' 202
docker exec "$name-app" node src/cli.ts approve "$code" 'Room 1'
post readings '{"co2_ppm":800}' 204
docker exec "$name-app" node src/cli.ts list

# Every firmware this release is built with arrives as it was signed
docker exec --interactive "$name-app" node --input-type=module --eval '
  import { createHash } from "node:crypto"
  import { text } from "node:stream/consumers"
  for (const [type, { version }] of Object.entries(JSON.parse(await text(process.stdin)))) {
    const url = `http://127.0.0.1:3000/api/v1/firmware/${type}`
    const { sha256 } = JSON.parse((await (await fetch(url)).json()).description)
    const image = await (await fetch(`${url}/${version}`)).bytes()
    if (createHash("sha256").update(image).digest("hex") !== sha256) throw new Error(`${type} ${version} arrives changed`)
    console.log(`${type} ${version}: ${image.length} bytes`)
  }' < firmware.json || fail 'a firmware does not arrive'

docker stop "$name-app" >/dev/null
code="$(docker inspect --format '{{.State.ExitCode}}' "$name-app")"
[ "$code" = 0 ] || fail "the app ended with code $code when it was stopped"

echo "Smoke test passed: $health"
