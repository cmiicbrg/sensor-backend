import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import type { Pool } from 'pg'
import { buildApp } from '../src/app.ts'
import { fetchFirmware } from '../src/fetch-firmware.ts'
import { loadFirmware } from '../src/firmware.ts'
import { folder } from './helpers.ts'

const config = { host: '', port: 0, logLevel: 'silent', databaseUrl: '', version: 'dev', gitSha: 'unknown' }
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const source = {
  repository: 'someone/co2-ampel',
  version: 'v1.2.3',
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
}
const image = Buffer.from('a firmware \0\xff', 'latin1')
const sha256 = createHash('sha256').update(image).digest('hex')
const signed = (description: object, key = privateKey) => {
  // The line break is part of what is signed
  const text = Buffer.from(JSON.stringify(description, null, 2) + '\n')
  return { 'firmware.json': text, 'firmware.json.sig': sign('sha256', text, key), 'firmware.bin': image }
}
const good = signed({ type: 'co2-ampel', version: 'v1.2.3', size: image.length, sha256 })

/** Fetches a release with these files from a server that redirects like GitHub. */
async function fetched(t: TestContext, files: Record<string, Buffer>, version = 'v1.2.3'): Promise<string> {
  const github = createServer((request, response) => {
    const [, name = ''] = new RegExp(`^/someone/co2-ampel/releases/download/${version}/(.+)$`).exec(request.url ?? '') ?? []
    const stored = files[(request.url ?? '').replace('/stored/', '')]
    if (files[name]) response.writeHead(302, { location: `/stored/${name}` }).end()
    else response.writeHead(stored ? 200 : 404).end(stored)
  })
  await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve))
  t.after(() => github.close())
  const dir = await folder({})
  await fetchFirmware({ 'co2-ampel': { ...source, version } }, dir, `http://127.0.0.1:${(github.address() as AddressInfo).port}`)
  return dir
}

test('a device gets the firmware of its type and can check it', async (t) => {
  const app = await buildApp(config, {} as Pool, await loadFirmware(await fetched(t, good)))

  const latest = await app.inject('/api/v1/firmware/co2-ampel')
  assert.equal(latest.statusCode, 200)
  const { description, signature } = latest.json<{ description: string, signature: string }>()
  assert.ok(verify('sha256', Buffer.from(description), publicKey, Buffer.from(signature, 'base64')))
  assert.deepEqual(JSON.parse(description), { type: 'co2-ampel', version: 'v1.2.3', size: image.length, sha256 })

  const download = await app.inject('/api/v1/firmware/co2-ampel/v1.2.3')
  assert.equal(download.statusCode, 200)
  assert.equal(download.headers['content-type'], 'application/octet-stream')
  assert.equal(download.headers['content-length'], String(image.length))
  assert.deepEqual(download.rawPayload, image)

  for (const path of ['co2-ampel/v1.2.2', 'other', 'other/v1.2.3']) {
    const response = await app.inject(`/api/v1/firmware/${path}`)
    assert.equal(response.statusCode, 404, path)
    assert.deepEqual(response.json(), { error: 'not_found' })
  }
})

test('firmware the devices would refuse is not fetched', async (t) => {
  const description = { type: 'co2-ampel', version: 'v1.2.3', size: image.length, sha256 }
  const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  const cases: [string, Record<string, Buffer>, RegExp][] = [
    ['signed by someone else', signed(description, stranger), /^co2-ampel v1\.2\.3: the description is not signed with the key/],
    ['changed after signing', { ...good, 'firmware.json': Buffer.from(JSON.stringify(description)) }, /not signed with the key/],
    ['not signed at all', { 'firmware.json': good['firmware.json'], 'firmware.bin': image }, /firmware\.json\.sig answers 404/],
    ['another image', { ...good, 'firmware.bin': Buffer.from(image).fill('x', 0, 1) }, /sha256 is \w+ in the description, but/],
    ['half an image', { ...good, 'firmware.bin': image.subarray(1) }, /size is 13 in the description, but 12 here/],
    ['for other devices', signed({ ...description, type: 'other' }), /type is other in the description/],
    ['another version', signed({ ...description, version: 'v1.2.2' }), /version is v1\.2\.2 in the description/],
  ]
  for (const [name, files, message] of cases) {
    await assert.rejects(fetched(t, files), (err: Error) => {
      assert.match(err.message, message, name)
      return true
    }, name)
  }
})

test('a version the devices could not compare is not fetched', async (t) => {
  for (const version of ['1.2.3', 'v1.2', 'v1.2.3-rc1']) {
    const files = signed({ type: 'co2-ampel', version, size: image.length, sha256 })
    await assert.rejects(fetched(t, files, version), /the version must be three numbers/, version)
  }
})

test('firmware that is no longer listed is gone after the next fetch', async (t) => {
  const dir = await fetched(t, good)
  assert.deepEqual([...(await loadFirmware(dir)).keys()], ['co2-ampel'])
  await fetchFirmware({}, dir)
  assert.equal((await loadFirmware(dir)).size, 0)
})

test('without any firmware the app starts all the same', async () => {
  assert.equal((await loadFirmware('/does/not/exist')).size, 0)
  assert.equal((await loadFirmware(await folder({}))).size, 0)
})
