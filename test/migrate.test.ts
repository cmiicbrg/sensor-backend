import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate } from '../src/migrate.ts'
import { loadMigrations } from '../src/migrations.ts'
import { createDatabase, folder, query, SERVER_PASSWORD } from './helpers.ts'

const FIRST = { '9001_first.sql': 'create table one (id integer)' }

/** A database and a function that runs this release's migrations with these files after them. It returns which of these files ran. */
async function setUp(t: TestContext) {
  const { ownerUrl, serverUrl } = await createDatabase(t)
  const own = Object.fromEntries((await loadMigrations()).map(({ name, sql }) => [name, sql]))
  const run = async (files: Record<string, string>, serverPassword = SERVER_PASSWORD) => {
    const applied = await migrate({ databaseUrl: ownerUrl, serverPassword }, await folder({ ...own, ...files }))
    return applied.filter((name) => name in files)
  }
  return { ownerUrl, serverUrl, run }
}

test('this release\'s migrations run once, and the server can then connect and read them', async (t) => {
  const { ownerUrl, serverUrl } = await createDatabase(t)
  const own = (await loadMigrations()).map((migration) => migration.name)
  assert.deepEqual(await migrate({ databaseUrl: ownerUrl, serverPassword: SERVER_PASSWORD }), own)
  assert.deepEqual(await migrate({ databaseUrl: ownerUrl, serverPassword: SERVER_PASSWORD }), [])
  assert.deepEqual(await query(serverUrl, 'select name from schema_migration order by name'), own.map((name) => ({ name })))
})

test('a later release adds its migrations; an earlier one then refuses the database', async (t) => {
  const { run } = await setUp(t)
  const second = { ...FIRST, '9002_second.sql': 'create table two (id integer)' }
  await run(FIRST)
  assert.deepEqual(await run(second), ['9002_second.sql'])
  await assert.rejects(run(FIRST), /the database has the migration 9002_second.sql, this release has none in its place/)
})

test('a migration that was edited, removed or squeezed in between is refused', async (t) => {
  const { run } = await setUp(t)
  await run({ ...FIRST, '9003_third.sql': 'create table three (id integer)' })
  await assert.rejects(run({ '9001_first.sql': 'create table other (id integer)', '9003_third.sql': 'create table three (id integer)' }), /9001_first.sql was changed after it ran/)
  await assert.rejects(run({ '9003_third.sql': 'create table three (id integer)' }), /this release has 9003_third.sql in its place/)
  await assert.rejects(run({ ...FIRST, '9002_late.sql': 'create table two (id integer)', '9003_third.sql': 'create table three (id integer)' }), /this release has 9002_late.sql in its place/)
  await assert.rejects(run({ ...FIRST, '2_wrong.sql': '' }), /2_wrong.sql is not named like a migration/)
})

test('a migration that fails leaves the database as it was', async (t) => {
  const { ownerUrl, run } = await setUp(t)
  await assert.rejects(run({ ...FIRST, '9002_broken.sql': 'create table two (id nothing)' }), /9002_broken.sql failed, nothing was changed: type "nothing" does not exist/)
  assert.deepEqual(await query(ownerUrl, 'select relname from pg_class where relnamespace = \'public\'::regnamespace'), [])
})

test('two runs at the same time do not get in each other\'s way', async (t) => {
  const { run } = await setUp(t)
  const results = await Promise.all([run(FIRST), run(FIRST)])
  assert.deepEqual(results.flat(), ['9001_first.sql'])
})

test('the server may do nothing that is not listed, whatever rights it had before', async (t) => {
  const { ownerUrl, serverUrl, run } = await setUp(t)
  await run(FIRST)
  await query(ownerUrl, 'grant all on one to sensor_backend_server; grant create on schema public to public')
  await run(FIRST)
  for (const sql of ['select * from one', 'create table two (id integer)', 'delete from schema_migration', 'create temporary table two (id integer)', 'create role other']) {
    await assert.rejects(query(serverUrl, sql), /permission denied/, sql)
  }
})

test('the server\'s password follows its file', async (t) => {
  const { serverUrl, run } = await setUp(t)
  await run(FIRST)
  await run(FIRST, 'new')
  await assert.rejects(query(serverUrl, 'select 1'), /password authentication failed/)
})
