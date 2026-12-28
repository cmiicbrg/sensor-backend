// The settings, read from the environment once at the start. A missing or
// wrong one stops the process with a message that names it.

import { readFileSync } from 'node:fs'

export interface Config {
  host: string
  port: number
  logLevel: string
  /** Connection of the server's own role, password included */
  databaseUrl: string
  /** What was built, reported by /api/health; the image sets both */
  version: string
  gitSha: string
}

export interface MigrationConfig {
  /** Connection of the database's owner, password included; the server never gets it */
  databaseUrl: string
  /** The password the server's role gets */
  serverPassword: string
}

export class ConfigError extends Error {
  override name = 'ConfigError'
}

type Env = Record<string, string | undefined>

export function loadConfig(env: Env): Config {
  return {
    host: env.HOST || '127.0.0.1',
    port: port(env.PORT || '3000'),
    logLevel: logLevel(env.LOG_LEVEL || 'info'),
    databaseUrl: databaseUrl(env, 'DATABASE_URL', 'DATABASE_PASSWORD_FILE'),
    version: env.APP_VERSION || 'dev',
    gitSha: env.GIT_SHA || 'unknown',
  }
}

export function loadMigrationConfig(env: Env): MigrationConfig {
  return {
    databaseUrl: databaseUrl(env, 'MIGRATION_DATABASE_URL', 'MIGRATION_DATABASE_PASSWORD_FILE'),
    serverPassword: secret(env, 'DATABASE_PASSWORD_FILE'),
  }
}

function port(value: string): number {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new ConfigError(`PORT must be a number from 1 to 65535, not ${value}`)
  return number
}

function logLevel(value: string): string {
  const levels = ['error', 'warn', 'info', 'debug']
  if (!levels.includes(value)) throw new ConfigError(`LOG_LEVEL must be one of ${levels.join(', ')}, not ${value}`)
  return value
}

/** The URL names the user, the host and the database; the password comes from its file. */
function databaseUrl(env: Env, urlName: string, passwordName: string): string {
  const value = env[urlName]
  if (!value) throw new ConfigError(`${urlName} must be set, e.g. postgres://user@host:5432/database`)
  if (!URL.canParse(value) || !value.startsWith('postgres://')) throw new ConfigError(`${urlName} must be a URL such as postgres://user@host:5432/database`)
  const url = new URL(value)
  if (url.password || url.searchParams.has('password')) throw new ConfigError(`${urlName} must not contain the password: anyone who can list processes or containers would see it. Put it into a file and set ${passwordName}`)
  url.password = encodeURIComponent(secret(env, passwordName))
  return url.toString()
}

function secret(env: Env, name: string): string {
  const file = env[name]
  if (!file) throw new ConfigError(`${name} must be set to the path of the file with the password`)
  let value: string
  try {
    value = readFileSync(file, 'utf8').trim()
  } catch (err) {
    throw new ConfigError(`${name}: cannot read ${file} (${(err as NodeJS.ErrnoException).code})`)
  }
  if (!value) throw new ConfigError(`${name}: ${file} is empty`)
  return value
}
