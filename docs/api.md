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
