import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import pg from 'pg'
import { migrate } from '../src/migrate.ts'

/** The server of scripts/dev-db.sh, unless the environment names another one. */
const SERVER = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:dev@127.0.0.1:5434/postgres'

/** With characters that mean something in a URL or in SQL */
export const SERVER_PASSWORD = 'a p@ss:w/rd%\'"'

let count = 0

/** A new, empty database that is gone after the test. */
export async function createDatabase(t: TestContext): Promise<{ ownerUrl: string, serverUrl: string }> {
  const name = `test_${process.pid}_${count++}`
  await query(SERVER, `create database ${name}`)
  t.after(() => query(SERVER, `drop database ${name} with (force)`))
  const url = new URL(SERVER)
  url.pathname = name
  const ownerUrl = url.toString()
  url.username = 'sensor_backend_server'
  url.password = encodeURIComponent(SERVER_PASSWORD)
  return { ownerUrl, serverUrl: url.toString() }
}

/** A database with this release's schema, and the server's connection to it. */
export async function migratedDatabase(t: TestContext): Promise<{ ownerUrl: string, serverUrl: string, db: pg.Pool }> {
  const urls = await createDatabase(t)
  await migrate({ databaseUrl: urls.ownerUrl, serverPassword: SERVER_PASSWORD })
  const db = new pg.Pool({ connectionString: urls.serverUrl })
  // Dropping the database ends its connections
  db.on('error', () => {})
  t.after(() => db.end())
  return { ...urls, db }
}

export async function query<R extends pg.QueryResultRow>(url: string, sql: string): Promise<R[]> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    return (await client.query<R>(sql)).rows
  } finally {
    await client.end()
  }
}

/** A temporary folder with these files. */
export async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'sensor-backend-'))
  await Promise.all(Object.entries(files).map(([name, content]) => writeFile(path.join(dir, name), content)))
  return dir
}
