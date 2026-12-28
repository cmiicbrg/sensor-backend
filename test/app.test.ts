import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { buildApp } from '../src/app.ts'

const config = { host: '127.0.0.1', port: 3000, logLevel: 'silent', databaseUrl: '', version: 'v1.2.3', gitSha: 'abc1234' }
const up = { query: async () => ({ rows: [] }) } as unknown as Pool
const down = { query: () => Promise.reject(new Error('connect ECONNREFUSED db:5432')) } as unknown as Pool

test('the health check reports the database and what was built', async () => {
  const response = await (await buildApp(config, up)).inject('/api/health')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { status: 'ok', db: 'up', version: 'v1.2.3', gitSha: 'abc1234' })
  assert.equal(response.headers['cache-control'], 'no-store')
})

test('without its database the health check fails, but says nothing about the reason', async () => {
  const response = await (await buildApp(config, down)).inject('/api/health')
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { status: 'degraded', db: 'down', version: 'v1.2.3', gitSha: 'abc1234' })
})

test('a flood of health checks does not reach the database', async () => {
  let queries = 0
  const counting = { query: async () => queries++ } as unknown as Pool
  const app = await buildApp(config, counting)
  for (let i = 0; i < 60; i++) assert.equal((await app.inject('/api/health')).statusCode, 200)
  assert.equal((await app.inject('/api/health')).statusCode, 429)
  assert.equal((await app.inject({ url: '/api/health', remoteAddress: '10.0.0.1' })).statusCode, 200)
  assert.equal(queries, 61)
})

test('an unknown path is answered in JSON', async () => {
  const response = await (await buildApp(config, up)).inject('/nothing')
  assert.equal(response.statusCode, 404)
  assert.deepEqual(response.json(), { error: 'not_found' })
})

test('an error inside is not explained to the sender', async () => {
  const app = await buildApp(config, up)
  app.get('/broken', () => Promise.reject(new Error('password authentication failed')))
  const response = await app.inject('/broken')
  assert.equal(response.statusCode, 500)
  assert.deepEqual(response.json(), { error: 'internal_error' })
})

test('a request is taken as it is or refused with the reason', async () => {
  const app = await buildApp(config, up)
  app.post('/value', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { type: 'integer' } } } },
  }, async () => ({}))
  const send = async (payload: string) => {
    const response = await app.inject({ method: 'POST', url: '/value', headers: { 'content-type': 'application/json' }, payload })
    return [response.statusCode, response.json<{ message?: string }>().message]
  }
  assert.deepEqual(await send('{"value":1}'), [200, undefined])
  assert.deepEqual(await send('{"value":"1"}'), [400, 'body/value must be integer'])
  assert.deepEqual(await send('{"value":1,"other":2}'), [400, 'body must NOT have additional properties'])
  assert.equal((await send('{'))[0], 400)
  assert.equal((await send(`{"value":"${'x'.repeat(16 * 1024)}"}`))[0], 413)
})
