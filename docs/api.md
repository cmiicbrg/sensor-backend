# What a device talks to

Everything is JSON over HTTPS. The device checks the server's certificate and sends nothing if that fails.

## The key

A device makes up its own key once: 32 random bytes, written as 64 characters `0-9a-f`. It sends the key with every request:

```text
Authorization: Bearer 4f1c…e2
```

The key belongs to one server. When someone sets another server address, the device makes up a new key, so that the new server never sees the old one.

The **code** of a device is the first 8 characters of the SHA-256 of its key (of the 64 characters, not of the 32 bytes). The device shows it during its setup, and the operator approves the device with it. Without the code, a stranger could ask for approval under the number of someone else's device.

## Sending a reading

```http
POST /api/v1/readings

{ "co2_ppm": 812, "temperature": 21.3, "humidity": 40, "pressure": 981.2, "extra": { "rssi": -61 } }
```

Once a minute, with the average of that minute. The server adds the time. A device leaves out what it does not measure, but sends at least one value.

| Field | Unit | Range |
| --- | --- | --- |
| `co2_ppm` | ppm | 0 to 40000 |
| `temperature` | °C | -50 to 100 |
| `humidity` | % relative | 0 to 100 |
| `pressure` | hPa, at the device, not at sea level | 300 to 1100 |
| `extra` | 1 to 20 values of the device's own | numbers, true or false, texts of up to 64 printable ASCII characters |

The names in `extra` start with a letter, followed by up to 31 letters, digits or `_`. A reading with an unknown field or an impossible value is refused as a whole.

| Answer | Meaning | What the device does |
| --- | --- | --- |
| 204 | Stored | |
| 400 | Something in the reading is wrong, `message` says what | It is a bug in the firmware |
| 401 | No approved device has this key | Registers |
| 429 | More than 10 readings in a minute | Sends the next one a minute later |
| 5xx | The server has a problem | Sends the next one a minute later |

## Registering

```http
POST /api/v1/devices

{ "type": "co2-ampel", "serial": "1234567" }
```

`type` is the kind of device: small letters, digits and `-`, starting with a letter. `serial` is its own number: letters, digits and `-`. Both have up to 32 characters.

| Answer | Meaning |
| --- | --- |
| 202 `waiting` | An operator has to approve the device |
| 200 `active` | The device is approved and can send readings |
| 503 `too_many_waiting` | 100 devices are waiting already |

So a device needs no memory of where it stands: it sends its reading every minute, and registers whenever the answer is 401. A device that has not asked for a day is taken off the list of waiting ones.

## Updating the firmware

```http
GET /api/v1/firmware/co2-ampel
```

```json
{
  "description": "{\"type\":\"co2-ampel\",\"version\":\"v1.2.3\",\"size\":1915824,\"sha256\":\"9f86…08\"}",
  "signature": "MEUCIQ…"
}
```

`description` is JSON inside a text, because the signature belongs to exactly this text. `signature` is base64 of an ECDSA signature (curve P-256, SHA-256, DER), which `mbedtls_pk_verify` takes as it is.

The device has the public key built in. It installs a firmware only if all of this is true, in this order:

1. The signature belongs to the text in `description`.
2. `type` is its own, and `version` is newer than the one it runs. Otherwise someone could send it another device's firmware, or an old one with a known hole.
3. `GET /api/v1/firmware/<type>/<version>` returns `size` bytes with the checksum `sha256`.

A version is always `v` and three numbers, compared as numbers from left to right: `v1.10.0` is newer than `v1.9.3`.

Neither request needs a key: a device can be updated even if it is not approved. The server only has the newest version. It answers 404 for any other, and for a type it has no firmware for; the device then asks again later.

## Releasing a firmware

The backend takes the firmware from a release on GitHub with these three files:

| File | Content |
| --- | --- |
| `firmware.bin` | What the device installs. Anyone can download it, so it must not contain a password |
| `firmware.json` | The description: `type`, `version` (the tag of the release, `v` and three numbers such as `v1.2.3`), `size` and `sha256` of `firmware.bin` |
| `firmware.json.sig` | The signature of `firmware.json` |

```bash
# Once for each type of device
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out firmware.key
openssl pkey -in firmware.key -pubout -outform DER | base64 --wrap 0    # the public key

# For each release
openssl dgst -sha256 -sign firmware.key -out firmware.json.sig firmware.json
```

Whoever has `firmware.key` can install anything on the devices, and without it they can never be updated again. Keep a copy in a safe place, and never on the server.
