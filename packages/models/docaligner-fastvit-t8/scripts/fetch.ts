// Downloads the model file named in manifest.json from this repository's GitHub release and checks
// its SHA-256. The file is too large for git, so it is fetched before packing and in CI.
//
// Usage: bun scripts/fetch.ts   (does nothing when the file is already there with the right hash)

import { createHash } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The release that holds the model file as an asset. */
const RELEASE_URL =
  'https://github.com/sivefunc/rn-scanner/releases/download/models-docaligner-fastvit-t8-v1/'

const root = new URL('../', import.meta.url)
const manifest = (await Bun.file(new URL('manifest.json', root)).json()) as {
  file: string
  sha256: string
}
const target = fileURLToPath(new URL(manifest.file, root))

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

if (existsSync(target) && sha256(await Bun.file(target).bytes()) === manifest.sha256) {
  console.log(`${manifest.file}: present, sha256 matches`)
  process.exit(0)
}

const url = RELEASE_URL + manifest.file
console.log(`Downloading ${url}`)
const response = await fetch(url)
if (!response.ok) throw new Error(`Download failed: HTTP ${response.status} for ${url}`)
const bytes = new Uint8Array(await response.arrayBuffer())
const actual = sha256(bytes)
if (actual !== manifest.sha256) {
  throw new Error(`sha256 mismatch for ${url}: expected ${manifest.sha256}, got ${actual}`)
}

// Write next to the target and rename, so an interrupted download never leaves a partial model.
const partial = `${target}.partial`
try {
  await Bun.write(partial, bytes)
  renameSync(partial, target)
} finally {
  rmSync(partial, { force: true })
}
console.log(`${manifest.file}: downloaded, sha256 matches (${bytes.length} bytes)`)
