# Running sensor-backend

Two containers, the app and its PostgreSQL, run as systemd units (Quadlet) of a user without rights. They follow the line `v1` of the published images and update themselves every night. A reverse proxy on the same host ends TLS.

The files here are the same on every host. A host adds two passwords and the name in its proxy.

## The host

Linux with systemd, Podman 5 or newer, nginx and a user of its own, called `sensors` here:

```bash
sudo useradd --create-home --shell /bin/bash sensors
sudo loginctl enable-linger sensors
```

As this user, in a copy of this repository:

```bash
mkdir -p ~/sensor-backend/secrets ~/.config/containers/systemd ~/.config/containers/registries.d ~/.config/systemd/user
cp deploy/quadlet/* ~/.config/containers/systemd/
cp -r deploy/systemd/* ~/.config/systemd/user/

# Only images signed by this repository
cp deploy/cosign.pub ~/sensor-backend/
cp deploy/policy.json ~/.config/containers/
cp deploy/registries.d/ghcr.yaml ~/.config/containers/registries.d/
```

With another user name, change the two paths in `~/.config/containers/policy.json`. The policy refuses every other image for this user.

## Passwords

```bash
cd ~/sensor-backend/secrets
umask 077
openssl rand -hex 24 > owner-password     # the database's owner, for the migrations
openssl rand -hex 24 > server-password    # the app
chmod 440 owner-password
chmod 400 server-password
podman unshare chown 10001:70 owner-password
podman unshare chown 10001:10001 server-password
```

10001 is the user inside the app's image, 70 the group of PostgreSQL inside its own. Afterwards only `podman unshare` can change the files.

To change the app's password, write a new file and restart `sensor-backend`. The owner's password is fixed when the database is created.

## First start

```bash
systemctl --user daemon-reload
systemctl --user start sensor-backend
curl http://127.0.0.1:3000/api/health
systemctl --user enable --now podman-auto-update.timer
```

The start also starts the database and runs the migrations. If something is wrong, `journalctl --user -u sensor-backend` names it.

Then set up the proxy with [nginx.example.conf](nginx.example.conf). The app must be reachable only through it; the devices accept only certificates of Let's Encrypt.

If port 3000 is taken, use another one, here and in the proxy:

```ini
# ~/.config/containers/systemd/sensor-backend.container.d/port.conf
[Container]
PublishPort=
PublishPort=127.0.0.1:3010:3000
```

## Devices

A new device registers itself as soon as it can reach the backend. It can send readings once you approve it:

```bash
alias sensors='podman exec sensor-backend node src/cli.ts'

sensors list                                  # devices, and the ones waiting
sensors approve 1a2b3c4d "Room 101"           # the code, and where the device is
sensors move co2-ampel 1234567 "Room 102"     # old readings stay with the old room
sensors revoke co2-ampel 1234567              # stolen or broken
```

**Compare the code** in the list with the one the device shows in its setup. Anyone who can reach the backend can ask for approval under the number of your device, but not with its code.

A device that was set up again has a new code. Approve that, without a room if it is still in the same one; its old key then no longer works. `known_in` in the list shows the room of a device that is already known. If you did not set it up again, someone else is asking.

A stolen device keeps asking after `revoke`. Leave it waiting.

## Updates

`podman-auto-update.timer` pulls new images every night and restarts what changed. A release that does not start stays down and is not replaced by the previous one, because that would refuse the changed database. The units keep trying with the newest image, so the next release repairs it. Watch `/api/health` from outside to notice.

To stay on one release, name it in both places for the app, and for the database in the same way:

```ini
# ~/.config/containers/systemd/sensor-backend.container.d/pin.conf
[Container]
Image=ghcr.io/cmiicbrg/sensor-backend:v1.2.3

[Service]
Environment=MIGRATION_IMAGE=ghcr.io/cmiicbrg/sensor-backend:v1.2.3
```

## Backups

All data is in the volume `sensor-backend-db`. A dump works at any time:

```bash
podman exec sensor-backend-postgres pg_dump -U postgres -Fc sensor_backend > sensor-backend.dump
```

To restore it into a new installation, with the app stopped, and then start the app, which sets up its role and rights again:

```bash
podman exec -i sensor-backend-postgres pg_restore -U postgres -d sensor_backend --clean --if-exists --no-privileges < sensor-backend.dump
```

A new line, such as `v2`, may bring a new major version of PostgreSQL, which cannot read the old data: dump, remove the volume, start the new version, restore.
