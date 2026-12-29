// Downloads the firmware named in firmware.json, while the image is built. It
// checks what a device checks: an image with firmware the devices would refuse
// is not even built.

import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { FILES, FIRMWARE_DIR, type Description } from './firmware.ts'

export interface Source {
  /** On GitHub, e.g. cmiicbrg/esp32-co2-ampel */
  repository: string
  /** The tag of the release, e.g. v1.2.3 */
  version: string
  /** The one the devices have, as base64 of its DER form */
  publicKey: string
}

export async function fetchFirmware(sources: Record<string, Source>, dir = FIRMWARE_DIR, github = 'https://github.com'): Promise<void> {
  // Nothing stays of a type that is no longer listed
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  for (const [type, source] of Object.entries(sources)) {
    const get = (name: string) => download(`${github}/${source.repository}/releases/download/${source.version}/${name}`)
    const [description, signature, image] = await Promise.all([get(FILES.description), get(FILES.signature), get(FILES.image)])
    try {
      check(type, source, description, signature, image)
    } catch (err) {
      throw new Error(`${type} ${source.version}: ${(err as Error).message}`, { cause: err })
    }
    await mkdir(path.join(dir, type), { recursive: true })
    await writeFile(path.join(dir, type, FILES.description), description)
    await writeFile(path.join(dir, type, FILES.signature), signature)
    await writeFile(path.join(dir, type, FILES.image), image)
    console.log(`${type} ${source.version}: ${image.length} bytes`)
  }
}

function check(type: string, source: Source, description: Buffer, signature: Buffer, image: Buffer): void {
  // The devices compare the three numbers to tell which version is newer
  if (!/^v\d+\.\d+\.\d+$/.test(source.version)) throw new Error('the version must be three numbers, such as v1.2.3')
  const key = createPublicKey({ key: Buffer.from(source.publicKey, 'base64'), format: 'der', type: 'spki' })
  // As text and back, because that is how the devices get it
  const text = description.toString()
  if (!verify('sha256', Buffer.from(text), key, signature)) throw new Error('the description is not signed with the key of these devices')
  const described = JSON.parse(text) as Description
  const actual: Description = { type, version: source.version, size: image.length, sha256: createHash('sha256').update(image).digest('hex') }
  for (const field of Object.keys(actual) as (keyof Description)[]) {
    if (described[field] !== actual[field]) throw new Error(`${field} is ${described[field]} in the description, but ${actual[field]} here`)
  }
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`${url} answers ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

if (import.meta.main) {
  try {
    const sources = await readFile(path.join(import.meta.dirname, '..', 'firmware.json'), 'utf8')
    await fetchFirmware(JSON.parse(sources) as Record<string, Source>)
  } catch (err) {
    console.error((err as Error).message)
    process.exit(1)
  }
}
