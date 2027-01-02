// Downloads a model package's file from its manifest's `url` and checks its SHA-256. Model files
// are too large for git, so they are fetched before packing, before a benchmark and in CI.
//
//   bun run model:fetch <model package dir>
//
// Does nothing when the file is already there with the right hash.

import { createHash } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseManifest } from '@sivefunc/react-native-scanner/src/manifest'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/**
 * Makes sure `<dir>/<manifest.file>` is the file the manifest names: downloads it from
 * `manifest.url` unless it is already there with the manifest's sha256.
 *
 * @param dir The model package's folder (its `manifest.json`).
 * @returns One line saying what happened, for the console.
 * @throws (rejects) when the manifest is invalid, the download fails, or the downloaded file's
 *   sha256 differs from the manifest's (nothing is written then).
 */
async function fetchModel(dir: string): Promise<string> {
  const manifest = parseManifest(await Bun.file(join(dir, 'manifest.json')).json())
  const target = join(dir, manifest.file)
  if (existsSync(target) && sha256(await Bun.file(target).bytes()) === manifest.sha256) {
    return `${manifest.file}: already present, sha256 ok`
  }
  const response = await fetch(manifest.url)
  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status} for ${manifest.url}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const actual = sha256(bytes)
  if (actual !== manifest.sha256) {
    throw new Error(
      `sha256 mismatch for ${manifest.url}: the manifest gives ${manifest.sha256}, the file has ${actual}`,
    )
  }
  // Written next to the target and renamed, so an interrupted download never leaves a partial
  // model under the final name.
  const partial = `${target}.partial`
  try {
    await Bun.write(partial, bytes)
    renameSync(partial, target)
  } finally {
    rmSync(partial, { force: true })
  }
  return `${manifest.file}: downloaded from ${manifest.url}, sha256 ok (${bytes.length} bytes)`
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('Usage: bun run model:fetch <model package dir>')
    process.exit(2)
  }
  try {
    console.log(await fetchModel(resolve(dir)))
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  }
}
