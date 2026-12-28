// The database's schema is what the files in migrations/ made of it, one
// after the other. They only ever go forward: a file that ran is not edited
// or removed, a change is a new file with the next number.

import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { ClientBase, Pool } from 'pg'

export const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations')

export interface Migration {
  name: string
  sql: string
  sha256: string
}

export class MigrationError extends Error {
  override name = 'MigrationError'
}

export async function loadMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const names = (await readdir(dir)).sort()
  const wrong = names.find((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  if (wrong) throw new MigrationError(`${wrong} is not named like a migration, e.g. 0002_devices.sql`)
  return Promise.all(names.map(async (name) => {
    const sql = await readFile(path.join(dir, name), 'utf8')
    return { name, sql, sha256: createHash('sha256').update(sql).digest('hex') }
  }))
}

/**
 * The files that have not run on this database yet. The ones that ran must be
 * the first files of this release, unchanged and in the same order. So a
 * release refuses a database that a newer one has already changed.
 */
export async function pendingMigrations(db: ClientBase | Pool, migrations: Migration[]): Promise<Migration[]> {
  const { rows } = await db.query<{ name: string, sha256: string }>('select name, sha256 from schema_migration order by name collate "C"')
  rows.forEach((applied, index) => {
    const file = migrations[index]
    if (file?.name !== applied.name) throw new MigrationError(`the database has the migration ${applied.name}, this release has ${file?.name ?? 'none'} in its place: a newer release changed the database, or a file was removed or added in between`)
    if (file.sha256 !== applied.sha256) throw new MigrationError(`${file.name} was changed after it ran; put the change into a new migration`)
  })
  return migrations.slice(rows.length)
}
