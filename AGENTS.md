# Instructions for agents

Read [README.md](README.md) first: structure, commands, migrations. [SECURITY.md](SECURITY.md) has the threat model; measure security findings against it.

- Keep it small. No setting, check or layer without a need today.
- The repository is public and describes no particular installation: no real host names, addresses or operator details, only `example.org`. What concerns one host only does not belong here.
- The backend serves more than one kind of device: nothing outside a device type's own code may assume a CO₂ traffic light.
- The app reads passwords and keys from files, never from environment values, and never puts them into a log or an answer.
- `docs/api.md` changes together with `src/api.ts`: devices in the field are built against it, so a released endpoint only gets additions.
- `deploy/README.md` changes together with the units, the settings and the secrets.
- `scripts/smoke-test.sh` and `deploy/quadlet/` run the images the same way; change both together.
- Dependencies are pinned exactly, actions by commit, images by digest.
- Comments say why, in simple English.
