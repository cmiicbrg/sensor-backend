// The operator's commands. They run in the app's container:
//   podman exec sensor-backend node src/cli.ts list

import pg, { type ClientBase } from 'pg'
import { dropOldRequests } from './api.ts'
import { loadConfig } from './config.ts'

const USAGE = `Commands:
  list                          all devices, and the ones waiting for approval
  approve <code> [<room>]       accept a waiting device; a known one keeps its
                                readings, and its room if none is given
  move <type> <serial> <room>   the device is in this room from now on
  revoke <type> <serial>        no longer accept the device's key`

/** Runs one command; what it prints goes to `print`. */
export async function run(db: ClientBase, args: string[], print: (text: string | object[]) => void): Promise<void> {
  await dropOldRequests(db)
  const [command, first = '', second = '', third = ''] = args
  switch (`${command} ${args.length - 1}`) {
    case 'list 0': return list(db, print)
    case 'approve 1':
    case 'approve 2': return approve(db, first, second, print)
    case 'move 3': return move(db, first, second, third, print)
    case 'revoke 2': return revoke(db, first, second, print)
    default: throw new Error(USAGE)
  }
}

type Print = Parameters<typeof run>[2]

// The code is the start of the key's hash. The device shows the same one in
// its setup: anyone can ask for approval as any device, but not with its key.
const CODE = 'left(encode(registration.key_hash, \'hex\'), 8)'
const ROOM = '(select room from device_location where device_id = device.id order by since desc limit 1)'

async function list(db: ClientBase, print: Print): Promise<void> {
  const waiting = await db.query<object>(
    `select ${CODE} as code, type, serial, first_contact, last_contact, ${ROOM} as known_in
      from registration left join device using (type, serial) order by first_contact`,
  )
  print(waiting.rows.length > 0 ? 'Waiting for approval:' : 'No device is waiting for approval')
  if (waiting.rows.length > 0) print(waiting.rows)

  const devices = await db.query<object>(
    `select type, serial, ${ROOM} as room, key_hash is null as revoked,
        (select max(time) from reading where device_id = device.id) as last_reading
      from device order by type, room, serial`,
  )
  print(devices.rows.length > 0 ? 'Devices:' : 'No devices yet')
  if (devices.rows.length > 0) print(devices.rows)
}

async function approve(db: ClientBase, code: string, room: string, print: Print): Promise<void> {
  const { rows: [request, another] } = await db.query<{ key_hash: Buffer, type: string, serial: string }>(
    `delete from registration where ${CODE} = $1 returning key_hash, type, serial`,
    [code.toLowerCase()],
  )
  if (!request) throw new Error(`No device is waiting with the code ${code}`)
  if (another) throw new Error(`More than one device is waiting with the code ${code}; let the right one create a new key`)

  // A known device has a new key, for instance because it was set up again
  const { rows: [device] } = await db.query<{ id: number, room: string | null }>(
    `insert into device (type, serial, key_hash) values ($1, $2, $3)
      on conflict (type, serial) do update set key_hash = excluded.key_hash
      returning id, ${ROOM} as room`,
    [request.type, request.serial, request.key_hash],
  )
  if (!device) throw new Error('The device could not be stored')
  if (!room && !device.room) throw new Error('This device is new: add the room it is in')
  if (room) await locate(db, device.id, room)
  print(`${request.type} ${request.serial} in ${room || device.room} is approved; no other key of this device is accepted`)
}

async function move(db: ClientBase, type: string, serial: string, room: string, print: Print): Promise<void> {
  const { rows: [device] } = await db.query<{ id: number }>('select id from device where type = $1 and serial = $2', [type, serial])
  if (!device) throw new Error(`There is no ${type} ${serial}`)
  if (!room) throw new Error('The room is empty')
  await locate(db, device.id, room)
  print(`${type} ${serial} is in ${room} from now on`)
}

async function revoke(db: ClientBase, type: string, serial: string, print: Print): Promise<void> {
  const { rowCount } = await db.query('update device set key_hash = null where type = $1 and serial = $2', [type, serial])
  if (!rowCount) throw new Error(`There is no ${type} ${serial}`)
  print(`${type} ${serial} is no longer accepted. It will ask for approval again; do not approve it if it was stolen`)
}

async function locate(db: ClientBase, id: number, room: string): Promise<void> {
  await db.query('insert into device_location (device_id, room) values ($1, $2)', [id, room])
}

if (import.meta.main) {
  try {
    const db = new pg.Client({ connectionString: loadConfig(process.env).databaseUrl })
    await db.connect()
    try {
      // A command that fails halfway changes nothing: end() without the commit rolls back
      await db.query('begin')
      await run(db, process.argv.slice(2), (text) => typeof text === 'string' ? console.log(text) : console.table(text))
      await db.query('commit')
    } finally {
      await db.end()
    }
  } catch (err) {
    console.error((err as Error).message)
    process.exit(1)
  }
}
