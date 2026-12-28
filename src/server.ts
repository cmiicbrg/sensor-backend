import pg from 'pg'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { loadFirmware } from './firmware.ts'
import { loadMigrations, pendingMigrations } from './migrations.ts'

try {
  await start()
} catch (err) {
  console.error(`Refusing to start: ${(err as Error).message}`)
  process.exit(1)
}

async function start(): Promise<void> {
  const config = loadConfig(process.env)
  const db = new pg.Pool({
    connectionString: config.databaseUrl,
    // An unreachable or stuck database becomes an error instead of a request that hangs
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    // The same limit here, for when the database does not even answer that
    query_timeout: 15_000,
  })
  const app = await buildApp(config, db, await loadFirmware())
  // Without a listener, losing an idle connection would end the process
  db.on('error', (err) => app.log.error({ err }, 'database connection lost'))
  app.addHook('onClose', () => db.end())

  const pending = await pendingMigrations(db, await loadMigrations())
  if (pending.length > 0) throw new Error(`the database lacks ${pending.map((migration) => migration.name).join(', ')}; run the migrations first (src/migrate.ts)`)

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, 'shutting down')
      void app.close()
    })
  }
  await app.listen({ host: config.host, port: config.port })
}
