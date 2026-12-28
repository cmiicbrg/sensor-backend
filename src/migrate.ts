// Brings the database to this release's schema. Runs before every start of
// the server, as the database's owner; with nothing to do it changes nothing.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import pg from 'pg'
import { loadMigrationConfig, type MigrationConfig } from './config.ts'
import { loadMigrations, MigrationError, pendingMigrations } from './migrations.ts'

/** Returns the names of the migrations that ran. All of them run in one transaction: a failure leaves the database as it was. */
export async function migrate(config: MigrationConfig, migrationsDir?: string): Promise<string[]> {
  const migrations = await loadMigrations(migrationsDir)
  const privileges = await readFile(path.join(import.meta.dirname, 'privileges.sql'), 'utf8')
  const client = new pg.Client({ connectionString: config.databaseUrl })
  await client.connect()
  try {
    await client.query('begin')
    // A second run at the same time waits here for the first one
    await client.query('select pg_advisory_xact_lock(1)')
    await client.query(`create table if not exists schema_migration (
      name text primary key,
      sha256 text not null,
      applied_at timestamptz not null default now()
    )`)
    const pending = await pendingMigrations(client, migrations)
    for (const { name, sql, sha256 } of pending) {
      try {
        await client.query(sql)
      } catch (err) {
        throw new MigrationError(`${name} failed, nothing was changed: ${(err as Error).message}`, { cause: err })
      }
      await client.query('insert into schema_migration (name, sha256) values ($1, $2)', [name, sha256])
    }
    await client.query(privileges)
    await client.query(`alter role sensor_backend_server password ${client.escapeLiteral(config.serverPassword)}`)
    await client.query('commit')
    return pending.map((migration) => migration.name)
  } finally {
    // Without the commit above, this rolls everything back
    await client.end()
  }
}

if (import.meta.main) {
  try {
    const applied = await migrate(loadMigrationConfig(process.env))
    console.log(applied.length > 0 ? `Migrations applied: ${applied.join(', ')}` : 'No migrations to apply')
  } catch (err) {
    console.error(`Migration failed: ${(err as Error).message}`)
    process.exit(1)
  }
}
