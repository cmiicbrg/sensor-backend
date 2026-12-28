// What the devices talk to. docs/api.md describes it for whoever writes the
// firmware of one.

import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { ClientBase, Pool } from 'pg'
import type { Firmware } from './firmware.ts'

/** Columns of the table reading, with what makes sense in them. A new measurement is a line here and a migration. */
const MEASUREMENTS = {
  co2_ppm: { type: 'number', minimum: 0, maximum: 40_000 },
  temperature: { type: 'number', minimum: -50, maximum: 100 },
  humidity: { type: 'number', minimum: 0, maximum: 100 },
  pressure: { type: 'number', minimum: 300, maximum: 1100 },
}
type Measurement = keyof typeof MEASUREMENTS
const COLUMNS = Object.keys(MEASUREMENTS) as Measurement[]

type Reading = Partial<Record<Measurement, number>> & { extra?: Record<string, unknown> }

const READING = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    ...MEASUREMENTS,
    // Flat and small, so that a device cannot fill the disk with it
    extra: {
      type: 'object',
      minProperties: 1,
      maxProperties: 20,
      propertyNames: { pattern: '^[A-Za-z][A-Za-z0-9_]{0,31}$' },
      additionalProperties: { anyOf: [{ type: 'number' }, { type: 'boolean' }, { type: 'string', pattern: '^[ -~]{0,64}$' }] },
    },
  },
}

const REGISTRATION = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'serial'],
  properties: {
    type: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$' },
    serial: { type: 'string', pattern: '^[A-Za-z0-9-]{1,32}$' },
  },
}

/** More than anyone sets up in one go; without a limit, a stranger could fill the disk. */
export const MAX_WAITING = 100

export function addApi(app: FastifyInstance, db: Pick<Pool, 'query'>, firmware: Map<string, Firmware>): void {
  app.post<{ Body: { type: string, serial: string } }>('/api/v1/devices', {
    schema: { body: REGISTRATION },
    // For all devices together; a waiting one asks once a minute
    config: { rateLimit: { max: 2 * MAX_WAITING, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const key = hashedKey(request)
    const active = await db.query('select from device where key_hash = $1', [key])
    if (active.rowCount) return { status: 'active' }

    await dropOldRequests(db)
    // A key keeps the name it first came with: the operator approves what the list showed
    const { rowCount } = await db.query(
      `insert into registration (key_hash, type, serial)
        select $1, $2, $3
        where (select count(*) from registration) < $4 or exists (select from registration where key_hash = $1)
        on conflict (key_hash) do update set last_contact = now()`,
      [key, request.body.type, request.body.serial, MAX_WAITING],
    )
    if (!rowCount) {
      request.log.warn('too many devices are waiting for approval')
      return reply.code(503).send({ error: 'too_many_waiting', message: 'Too many devices are waiting for approval' })
    }
    return reply.code(202).send({ status: 'waiting' })
  })

  app.post<{ Body: Reading }>('/api/v1/readings', {
    schema: { body: READING },
    // For each device; one reading a minute is normal
    config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (request) => request.headers.authorization ?? '' } },
  }, async (request, reply) => {
    const values = COLUMNS.map((column) => request.body[column])
    const { rowCount } = await db.query(
      `insert into reading (device_id, extra, ${COLUMNS.join(', ')})
        select id, $2, ${COLUMNS.map((_, index) => `$${index + 3}`).join(', ')}
        from device where key_hash = $1`,
      [hashedKey(request), request.body.extra, ...values],
    )
    if (!rowCount) throw refusal(401, 'unknown_key', 'No approved device has this key')
    return reply.code(204).send()
  })

  // Both without a key: the firmware is public, and a device gets its updates
  // even if it is not approved. The device checks the signature, not the app.
  app.get<{ Params: { type: string } }>('/api/v1/firmware/:type', async (request, reply) => {
    const latest = firmware.get(request.params.type)
    if (!latest) return reply.callNotFound()
    return { description: latest.description, signature: latest.signature.toString('base64') }
  })

  app.get<{ Params: { type: string, version: string } }>('/api/v1/firmware/:type/:version', async (request, reply) => {
    const latest = firmware.get(request.params.type)
    if (latest?.version !== request.params.version) return reply.callNotFound()
    return reply.type('application/octet-stream').send(latest.image)
  })
}

/**
 * Takes devices off the waiting list that have not asked for a day, and any
 * that asked once more at the very moment they were approved.
 */
export async function dropOldRequests(db: Pick<ClientBase, 'query'>): Promise<void> {
  await db.query('delete from registration where last_contact < now() - interval \'1 day\' or key_hash in (select key_hash from device)')
}

/** A device sends a key it made up itself. It is long and random, so a plain hash protects it. */
function hashedKey(request: FastifyRequest): Buffer {
  const key = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.authorization ?? '')?.[1]
  if (!key) throw refusal(401, 'invalid_key', 'The header Authorization must be "Bearer" and a key of 64 characters, 0-9 and a-f')
  return createHash('sha256').update(key).digest()
}

function refusal(statusCode: number, code: string, message: string): Error {
  return Object.assign(new Error(message), { statusCode, code })
}
