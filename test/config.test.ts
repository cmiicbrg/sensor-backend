import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { ConfigError, loadConfig, loadMigrationConfig } from '../src/config.ts'
import { folder } from './helpers.ts'

const dir = await folder({ server: 'p@ss/w:rd%\n', owner: 'owner\n', empty: '\n' })
const env = {
  DATABASE_URL: 'postgres://sensor_backend_server@db:5432/sensor_backend',
  DATABASE_PASSWORD_FILE: path.join(dir, 'server'),
}

test('the defaults suit a local start, and the password from the file ends up in the URL', () => {
  assert.deepEqual(loadConfig(env), {
    host: '127.0.0.1',
    port: 3000,
    logLevel: 'info',
    databaseUrl: 'postgres://sensor_backend_server:p%40ss%2Fw%3Ard%25@db:5432/sensor_backend',
    version: 'dev',
    gitSha: 'unknown',
  })
})

test('the migrations connect as the owner and get the server\'s password as it is', () => {
  const config = loadMigrationConfig({
    ...env,
    MIGRATION_DATABASE_URL: 'postgres://postgres@db:5432/sensor_backend',
    MIGRATION_DATABASE_PASSWORD_FILE: path.join(dir, 'owner'),
  })
  assert.deepEqual(config, { databaseUrl: 'postgres://postgres:owner@db:5432/sensor_backend', serverPassword: 'p@ss/w:rd%' })
})

test('a wrong setting is refused with a message that names it', () => {
  const refused: [Record<string, string | undefined>, RegExp][] = [
    [{ DATABASE_URL: undefined }, /DATABASE_URL must be set/],
    [{ DATABASE_URL: 'db:5432' }, /DATABASE_URL must be a URL/],
    [{ DATABASE_URL: 'postgres://user:secret@db/sensor_backend' }, /DATABASE_URL must not contain the password/],
    [{ DATABASE_URL: 'postgres://user@db/sensor_backend?password=secret' }, /DATABASE_URL must not contain the password/],
    [{ DATABASE_PASSWORD_FILE: undefined }, /DATABASE_PASSWORD_FILE must be set/],
    [{ DATABASE_PASSWORD_FILE: path.join(dir, 'missing') }, /DATABASE_PASSWORD_FILE: cannot read .*missing \(ENOENT\)/],
    [{ DATABASE_PASSWORD_FILE: path.join(dir, 'empty') }, /DATABASE_PASSWORD_FILE: .*empty is empty/],
    [{ PORT: '80a' }, /PORT must be a number/],
    [{ PORT: '65536' }, /PORT must be a number/],
    [{ LOG_LEVEL: 'loud' }, /LOG_LEVEL must be one of/],
  ]
  for (const [change, message] of refused) {
    assert.throws(() => loadConfig({ ...env, ...change }), (err) => err instanceof ConfigError && message.test(err.message) && !err.message.includes('secret'))
  }
})
