# Security

## Reporting a vulnerability

Please report it privately: on the **Security** tab of this repository, choose **Report a vulnerability**. Do not open a public issue. This is a small project maintained in spare time; expect a first answer within a week.

Only the latest release gets fixes.

## What is protected

- **The devices.** They run whatever firmware they accept, inside someone's network.
- **The readings.** They should come from the device they name. They also show when a room is in use, so they are not public.

The backend is still being built. The model below also covers what is not there yet: the firmware.

## Whom it protects against

- **Someone on the network** between a device and the backend, or anyone who can reach the backend. The devices talk to it over TLS and check its certificate. A device can only send readings after an operator has approved it, with a key of its own. The operator compares a code, so that nobody can slip in under the number of someone else's device.
- **Someone with a stolen device.** They can read its key and send wrong readings in its name until it is blocked. They get no other device's key and no access to stored readings.
- **Someone who has taken over the app or the server.** They can read the readings and add wrong ones, but not install firmware on the devices: those accept only firmware signed with a key that is never on the server. The app itself runs without rights on its host and cannot change the database's schema or the readings already stored.
- **Someone who can write to the image registry.** A host runs only images signed by this repository's release workflow.

## What is out of scope

- Whoever administers the host or the database, and whoever controls this repository on GitHub: the hosts run what it signs.
- Attackers who overload the backend with traffic.
- An older, correctly signed image served in place of the newest one. It starts only if no migration has been released since; a release that closes a serious hole should therefore contain one.
