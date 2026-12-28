import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { MAX_WAITING } from '../src/api.ts'
import { buildApp } from '../src/app.ts'
import { run } from '../src/cli.ts'
import { migratedDatabase, query } from './helpers.ts'

const config = { host: '', port: 0, logLevel: 'silent', databaseUrl: '', version: 'dev', gitSha: 'unknown' }
const newKey = () => randomBytes(32).toString('hex')
const codeOf = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 8)

/** The app on a real database, with a device's and an operator's view of it. */
async function setUp(t: TestContext) {
  const { ownerUrl, db } = await migratedDatabase(t)
  const app = await buildApp(config, db)
  const post = async (url: string, key: string, payload: object) => {
    const response = await app.inject({ method: 'POST', url: `/api/v1/${url}`, headers: { authorization: `Bearer ${key}` }, payload })
    const { error, status, message } = response.body ? response.json<Record<string, string>>() : {}
    return { code: response.statusCode, answer: error ?? status, message }
  }
  return {
    ownerUrl,
    db,
    register: (key: string, serial = '1234') => post('devices', key, { type: 'co2-ampel', serial }),
    send: (key: string, reading: object = { co2_ppm: 800 }) => post('readings', key, reading),
    /** What the command printed */
    command: async (...args: string[]) => {
      const printed: (string | object[])[] = []
      const client = await db.connect()
      try {
        await client.query('begin')
        await run(client, args, (text) => printed.push(text))
        await client.query('commit')
      } catch (err) {
        await client.query('rollback')
        throw err
      } finally {
        client.release()
      }
      return printed
    },
  }
}

test('a device registers, is approved with its code and can then send readings', async (t) => {
  const { db, register, send, command } = await setUp(t)
  const key = newKey()
  assert.deepEqual(await send(key), { code: 401, answer: 'unknown_key', message: 'No approved device has this key' })
  assert.deepEqual(await register(key), { code: 202, answer: 'waiting', message: undefined })
  assert.equal((await send(key)).code, 401)

  const [, waiting] = await command('list')
  assert.partialDeepStrictEqual(waiting, [{ code: codeOf(key), type: 'co2-ampel', serial: '1234', known_in: null }])
  await command('approve', codeOf(key), 'Room 1')

  assert.deepEqual(await register(key), { code: 200, answer: 'active', message: undefined })
  assert.equal((await send(key, { co2_ppm: 812.5, temperature: 21.3, humidity: 40, pressure: 981.2, extra: { rssi: -60, version: '1.0.0', heating: true } })).code, 204)
  const { rows } = await db.query<{ age: number }>('select *, extract(epoch from now() - time)::float as age from reading')
  assert.partialDeepStrictEqual(rows, [{ co2_ppm: 812.5, temperature: 21.3, humidity: 40, pressure: 981.2, extra: { rssi: -60, version: '1.0.0', heating: true } }])
  assert.ok(rows[0] && rows[0].age < 10)

  const printed = await command('list')
  assert.equal(printed[0], 'No device is waiting for approval')
  assert.partialDeepStrictEqual(printed[2], [{ type: 'co2-ampel', serial: '1234', room: 'Room 1', revoked: false }])
})

test('a request without a proper key is refused', async (t) => {
  const { register, send } = await setUp(t)
  for (const key of ['', 'abc', newKey().toUpperCase(), `${newKey()}0`]) {
    assert.equal((await register(key)).answer, 'invalid_key')
    assert.equal((await send(key)).answer, 'invalid_key')
  }
})

test('a reading with anything wrong in it is refused as a whole', async (t) => {
  const { db, register, send, command } = await setUp(t)
  const wrong: object[] = [
    {},
    { co2_ppm: -1 },
    { co2_ppm: '800' },
    { co2_ppm: null },
    { temperature: 200 },
    { humidity: 101 },
    { pressure: 98120 }, // Pa instead of hPa
    { co2_ppm: 800, time: '2026-01-01' },
    { co2_ppm: 800, device_id: 1 },
    { extra: {} },
    { extra: { nested: { a: 1 } } },
    { extra: { list: [1] } },
    { extra: { 'not a name': 1 } },
    { extra: { text: 'x'.repeat(65) } },
    { extra: { text: 'a\u0000b' } },
    { extra: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`v${i}`, i])) },
  ]
  for (const reading of wrong) {
    // A new device each time, because one may only send ten readings a minute
    const key = newKey()
    await register(key, codeOf(key))
    await command('approve', codeOf(key), 'Room 1')
    const { code, message } = await send(key, reading)
    assert.equal(code, 400, `${JSON.stringify(reading)}: ${message}`)
  }
  assert.equal((await db.query('select from reading')).rowCount, 0)
})

test('a device can only register under a plain name', async (t) => {
  const { register } = await setUp(t)
  for (const serial of ['', 'a b', '1\n2', '\u001b[2J', 'x'.repeat(33)]) assert.equal((await register(newKey(), serial)).code, 400)
})

test('a device that sends too often is slowed down, the others are not', async (t) => {
  const { register, send, command } = await setUp(t)
  const [fast, other] = [newKey(), newKey()]
  for (const key of [fast, other]) {
    await register(key, codeOf(key))
    await command('approve', codeOf(key), 'Room 1')
  }
  for (let i = 0; i < 10; i++) assert.equal((await send(fast)).code, 204)
  assert.equal((await send(fast)).code, 429)
  assert.equal((await send(other)).code, 204)
})

test('someone who asks in the name of a known device changes nothing until approved', async (t) => {
  const { register, send, command } = await setUp(t)
  const [key, stranger] = [newKey(), newKey()]
  await register(key)
  await command('approve', codeOf(key), 'Room 1')
  await register(stranger)
  assert.partialDeepStrictEqual((await command('list'))[1], [{ code: codeOf(stranger), serial: '1234', known_in: 'Room 1' }])
  assert.equal((await send(stranger)).code, 401)
  assert.equal((await send(key)).code, 204)
})

test('a waiting device keeps the name it first came with', async (t) => {
  const { register, command } = await setUp(t)
  const key = newKey()
  await register(key, 'first')
  await register(key, 'second')
  assert.partialDeepStrictEqual((await command('list'))[1], [{ serial: 'first' }])
})

test('a device that was set up again keeps its room and readings, and its old key ends', async (t) => {
  const { db, register, send, command } = await setUp(t)
  const [before, after] = [newKey(), newKey()]
  await register(before)
  await command('approve', codeOf(before), 'Room 1')
  await send(before)
  await register(after)
  await command('approve', codeOf(after))
  assert.equal((await send(before)).code, 401)
  assert.equal((await send(after)).code, 204)
  assert.deepEqual((await db.query('select count(*)::int as readings, count(distinct device_id)::int as devices from reading')).rows, [{ readings: 2, devices: 1 }])
})

test('a revoked device is refused and can only ask again', async (t) => {
  const { register, send, command } = await setUp(t)
  const key = newKey()
  await register(key)
  await command('approve', codeOf(key), 'Room 1')
  await command('revoke', 'co2-ampel', '1234')
  assert.equal((await send(key)).code, 401)
  assert.equal((await register(key)).answer, 'waiting')
  assert.partialDeepStrictEqual((await command('list'))[3], [{ serial: '1234', revoked: true }])
})

test('a device that moves leaves its old readings in the old room', async (t) => {
  const { db, register, command } = await setUp(t)
  const key = newKey()
  await register(key)
  await command('approve', codeOf(key), 'Room 1')
  await command('move', 'co2-ampel', '1234', 'Room 2')
  assert.deepEqual((await db.query('select room from device_location order by since')).rows, [{ room: 'Room 1' }, { room: 'Room 2' }])
  assert.partialDeepStrictEqual((await command('list'))[2], [{ room: 'Room 2' }])
})

test('a wrong command is refused and changes nothing', async (t) => {
  const { register, command } = await setUp(t)
  const key = newKey()
  await register(key)
  await assert.rejects(command('approve', codeOf(key)), /This device is new: add the room/)
  await assert.rejects(command('approve', '00000000', 'Room 1'), /No device is waiting with the code 00000000/)
  await assert.rejects(command('move', 'co2-ampel', '1234', 'Room 1'), /There is no co2-ampel 1234/)
  await assert.rejects(command('revoke', 'co2-ampel', '1234'), /There is no co2-ampel 1234/)
  for (const args of [[], ['list', 'all'], ['approve'], ['delete', 'x']]) await assert.rejects(command(...args), /^Error: Commands:/)
  assert.partialDeepStrictEqual((await command('list'))[1], [{ serial: '1234' }])
})

test('the list of waiting devices cannot be flooded for good', async (t) => {
  const { ownerUrl, register } = await setUp(t)
  const known = newKey()
  await register(known, 'early')
  await query(ownerUrl, `insert into registration (key_hash, type, serial) select sha256(n::text::bytea), 'flood', n from generate_series(2, ${MAX_WAITING}) n`)
  assert.deepEqual(await register(newKey()), { code: 503, answer: 'too_many_waiting', message: 'Too many devices are waiting for approval' })
  assert.equal((await register(known, 'early')).code, 202)
  await query(ownerUrl, 'update registration set last_contact = now() - interval \'25 hours\' where type = \'flood\'')
  assert.equal((await register(newKey())).code, 202)
  assert.deepEqual(await query(ownerUrl, 'select count(*)::int from registration'), [{ count: 2 }])
})

test('a request that has expired can no longer be approved', async (t) => {
  const { ownerUrl, register, command } = await setUp(t)
  const key = newKey()
  await register(key)
  await query(ownerUrl, 'update registration set last_contact = now() - interval \'25 hours\'')
  await assert.rejects(command('approve', codeOf(key), 'Room 1'), /No device is waiting/)
  assert.equal((await command('list'))[0], 'No device is waiting for approval')
})

test('a device that asked once more while it was approved is not listed as waiting', async (t) => {
  const { ownerUrl, register, command } = await setUp(t)
  const key = newKey()
  await register(key)
  await command('approve', codeOf(key), 'Room 1')
  await query(ownerUrl, 'insert into registration (key_hash, type, serial) select key_hash, type, serial from device')
  assert.equal((await command('list'))[0], 'No device is waiting for approval')
})

test('the app can add readings, but not change or remove them', async (t) => {
  const { db } = await setUp(t)
  for (const sql of ['update reading set co2_ppm = 0', 'delete from reading', 'update device_location set room = \'\'', 'insert into device_location (device_id, room, since) values (1, \'\', \'2020-01-01\')', 'delete from device', 'update device set serial = \'\'']) {
    await assert.rejects(db.query(sql), /permission denied/, sql)
  }
})
