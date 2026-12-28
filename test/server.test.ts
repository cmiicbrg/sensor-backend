// The real process, the way the container runs it

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { migrate } from '../src/migrate.ts'
import { createDatabase, folder, query, SERVER_PASSWORD } from './helpers.ts'

const PORT = '3999'
const dir = await folder({ password: SERVER_PASSWORD })

function startServer(serverUrl: string) {
  const url = new URL(serverUrl)
  url.password = ''
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'server.ts')], {
    env: { PORT, DATABASE_URL: url.toString(), DATABASE_PASSWORD_FILE: path.join(dir, 'password') },
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data: Buffer) => (output += data.toString()))
  const exited = new Promise<{ code: number | null, output: string }>((resolve) => {
    child.on('close', (code) => resolve({ code, output }))
  })
  return { child, exited }
}

test('the server answers once the migrations ran, and ends cleanly when asked to', async (t) => {
  const { ownerUrl, serverUrl } = await createDatabase(t)
  await migrate({ databaseUrl: ownerUrl, serverPassword: SERVER_PASSWORD })
  const { child, exited } = startServer(serverUrl)
  t.after(() => child.kill('SIGKILL'))
  let response: Response | undefined
  for (let i = 0; i < 100 && !response; i++) {
    response = await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => undefined)
    if (!response) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.deepEqual(await response?.json(), { status: 'ok', db: 'up', version: 'dev', gitSha: 'unknown' })
  child.kill('SIGTERM')
  assert.equal((await exited).code, 0)
})

test('the server does not start on a database without this release\'s migrations', async (t) => {
  const { ownerUrl, serverUrl } = await createDatabase(t)
  await migrate({ databaseUrl: ownerUrl, serverPassword: SERVER_PASSWORD })
  await query(ownerUrl, 'delete from schema_migration where name <> \'0001_baseline.sql\'')
  const { code, output } = await startServer(serverUrl).exited
  assert.equal(code, 1)
  assert.match(output, /Refusing to start: the database lacks 0002_devices.sql/)
})
