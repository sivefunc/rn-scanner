// Loading the WebAssembly core in Bun or Node (tests and scripts), from the files that
// `bun run wasm:build` writes. Apps on the web load it in the detector's worker instead
// (src/web/worker.ts).

import { readFile } from 'node:fs/promises'
import { type Core, type CoreFactory, instantiateCore } from './core'

/**
 * Loads `wasm/core.js` and `wasm/core.wasm` of this package, for Bun or Node.
 *
 * @throws (rejects) when a file is missing or not valid.
 */
export async function loadCore(): Promise<Core> {
  // Computed so that type checking does not depend on the build output.
  const moduleUrl = new URL('../../wasm/core.js', import.meta.url)
  const { default: factory } = (await import(moduleUrl.href)) as { default: CoreFactory }
  const { buffer, byteOffset, byteLength } = await readFile(
    new URL('../../wasm/core.wasm', import.meta.url),
  )
  return instantiateCore(factory, buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer)
}
