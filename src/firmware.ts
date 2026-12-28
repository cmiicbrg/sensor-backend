// The firmware the devices can update to. It comes with the image: the build
// downloads and checks it (fetch-firmware.ts), the app only hands it out.

import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

export const FIRMWARE_DIR = path.join(import.meta.dirname, '..', 'firmware')

/** What a firmware release consists of, and a folder in FIRMWARE_DIR for each type of device */
export const FILES = { description: 'firmware.json', signature: 'firmware.json.sig', image: 'firmware.bin' }

/** What is signed. The checksum in it covers the image. */
export interface Description {
  type: string
  version: string
  size: number
  sha256: string
}

export interface Firmware {
  version: string
  /** The text exactly as it was signed */
  description: string
  signature: Buffer
  image: Buffer
}

/** By type of device. All of it stays in memory, it is 2 MB for each. */
export async function loadFirmware(dir = FIRMWARE_DIR): Promise<Map<string, Firmware>> {
  const types = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    // Without an image, in development, there is none until someone fetches it
    if (err.code === 'ENOENT') return []
    throw err
  })
  return new Map(await Promise.all(types.map(async (type): Promise<[string, Firmware]> => {
    const read = (name: string) => readFile(path.join(dir, type, name))
    const description = (await read(FILES.description)).toString()
    const { version } = JSON.parse(description) as Description
    return [type, { version, description, signature: await read(FILES.signature), image: await read(FILES.image) }]
  })))
}
