import rateLimit from '@fastify/rate-limit'
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { addApi } from './api.ts'
import type { Config } from './config.ts'
import type { Firmware } from './firmware.ts'

export async function buildApp(config: Config, db: Pick<Pool, 'query'>, firmware = new Map<string, Firmware>()): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.logLevel },
    // Every device sends once a minute: a line for each request would bury the errors
    logController: new LogController({ disableRequestLogging: true }),
    // A reading is a few hundred bytes
    bodyLimit: 16 * 1024,
    // An unknown or mistyped field is an error of the device, not something to drop or convert
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  })

  // The sender learns what is wrong with a request, but nothing about an error in here
  app.setErrorHandler((err: FastifyError, request, reply) => {
    const status = err.statusCode ?? 500
    if (status < 500) return reply.code(status).send({ error: err.code ?? 'bad_request', message: err.message })
    request.log.error({ err, method: request.method, route: request.routeOptions.url }, 'request failed')
    return reply.code(status).send({ error: 'internal_error' })
  })
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))

  app.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
  })

  await app.register(rateLimit, { global: false })

  // Anyone may ask, and every answer costs a query. All requests through the
  // proxy count as one sender; the container's own check comes from inside.
  app.get('/api/health', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { version, gitSha } = config
    try {
      await db.query('select 1')
      return { status: 'ok', db: 'up', version, gitSha }
    } catch (err) {
      request.log.warn({ err }, 'the database does not answer')
      return reply.code(503).send({ status: 'degraded', db: 'down', version, gitSha })
    }
  })
  addApi(app, db, firmware)

  return app
}
