# sensor-backend

Receives and stores the readings of small sensor devices, such as the CO₂ traffic light [esp32-co2-ampel](https://github.com/cmiicbrg/esp32-co2-ampel), and delivers their firmware updates. It is not tied to one kind of device: a new one may need a migration or an endpoint, but no backend of its own.

**Under construction.** Devices can register, are approved by an operator, send their readings and fetch their firmware. There is no page or endpoint that shows the readings yet.

## How it is built

- One [Fastify](https://fastify.dev) app on Node.js, which runs the TypeScript files directly, without a build.
- PostgreSQL. The schema is what the numbered files in `migrations/` make of it.
- What a device sends and gets back: [docs/api.md](docs/api.md).
- Two container images, for the app and for its PostgreSQL, published and signed here. A host runs them with rootless Podman and updates itself every night: [deploy/README.md](deploy/README.md).
- What it protects against, and what it does not: [SECURITY.md](SECURITY.md).

## Development

Needs Node.js 26, Docker and a Unix shell (on Windows: WSL).

```bash
npm ci
npm run db      # an empty PostgreSQL on port 5434, for the tests and for development
npm test
npm run lint    # ESLint, markdownlint and the type check
scripts/smoke-test.sh   # builds the images and runs them like a host does
```

To run the app itself, put its settings into `.env` once:

```bash
mkdir -p .secrets
printf dev > .secrets/owner
printf dev > .secrets/server
cat > .env <<'EOF'
DATABASE_URL=postgres://sensor_backend_server@127.0.0.1:5434/postgres
DATABASE_PASSWORD_FILE=.secrets/server
MIGRATION_DATABASE_URL=postgres://postgres@127.0.0.1:5434/postgres
MIGRATION_DATABASE_PASSWORD_FILE=.secrets/owner
EOF
npm run migrate
npm run dev     # http://127.0.0.1:3000/api/health
```

The tests change the password of the server's role on the same PostgreSQL. After running them, `npm run migrate` sets it back.

### Extending it

- **Another kind of device** registers under its own `type` and sends the measurements it has. Nothing changes here.
- **A value only one kind of device has**, or one that is still being tried out, goes into `extra`.
- **A new measurement** that several kinds share is a line in `MEASUREMENTS` in [src/api.ts](src/api.ts), a migration that adds the column, and a line in [docs/api.md](docs/api.md).

### Firmware

[firmware.json](firmware.json) names the firmware this release delivers, one entry for each type of device:

```json
{
  "co2-ampel": {
    "repository": "cmiicbrg/esp32-co2-ampel",
    "version": "v1.2.3",
    "publicKey": "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE…"
  }
}
```

The image build downloads it from that release on GitHub and fails if the devices would refuse it. `npm run firmware` does the same for `npm run dev`. How to make such a release: [docs/api.md](docs/api.md#releasing-a-firmware).

To update the devices, raise `version` and release the backend. There is no way back to an older version: devices only install newer ones, so try each one on a device of your own first.

### Settings

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Connection of the app, without the password |
| `DATABASE_PASSWORD_FILE` | File with that password |
| `MIGRATION_DATABASE_URL` | Connection of the database's owner, only for the migrations |
| `MIGRATION_DATABASE_PASSWORD_FILE` | File with the owner's password |
| `HOST`, `PORT` | Where the app listens, `127.0.0.1` and `3000` unless set |
| `LOG_LEVEL` | `error`, `warn`, `info` (default) or `debug` |

### Migrations

A change of the schema is a new file with the next number, such as `migrations/0003_events.sql`. Once released, a file is never edited or removed. All pending files run in one transaction before the app starts, so none of them contains a `begin` or `commit` of its own.

A release runs only on the schema it was made for: it refuses a database that a newer release has already changed. What the app may do in the database is listed in [src/privileges.sql](src/privileges.sql); a new table is out of its reach until it is listed there.

## Releases

A tag such as `v1.2.3` on `main` publishes both images and moves the line `v1`, which the hosts follow. The version of the PostgreSQL image changes only with a new line, because its data needs a dump and a restore.

The signing key is made once, by a maintainer:

```bash
cosign generate-key-pair
gh secret set COSIGN_PRIVATE_KEY < cosign.key
gh secret set COSIGN_PASSWORD
mv cosign.pub deploy/    # commit it; keep cosign.key out of the repository
```

GitHub makes new packages private. The very first release therefore stops where it pulls the images like a host: make both packages public, then run the job again.
