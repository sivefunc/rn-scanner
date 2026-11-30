// Loading the WebAssembly core in Bun or Node (tests and scripts), from the files that
// `bun run wasm:build` writes. Apps on the web load it in the detector's worker instead
// (src/web/worker.ts).

import { type Core, type CoreFactory, instantiateCore } from './core'

/**
 * Loads the WebAssembly core built by `bun run wasm:build` (`wasm/core.js` and `wasm/core.wasm`
 * in this package), for Bun or Node.
 *
 * @param wasmUrl Where to read `core.wasm` from: a `file:` URL (read from disk) or any URL `fetch`
 *   reads; default the one next to `core.js`.
 * @throws (rejects) when a file is missing or not valid.
 */
export async function loadCore(
  wasmUrl: string | URL = new URL('../../wasm/core.wasm', import.meta.url),
): Promise<Core> {
  // Computed so that type checking does not depend on the build output.
  const moduleUrl = new URL('../../wasm/core.js', import.meta.url)
  const { default: factory } = (await import(moduleUrl.href)) as { default: CoreFactory }
  const url = new URL(wasmUrl)
  // Node's fetch does not read `file:` URLs (Bun's does).
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises')
    const bytes = await readFile(url)
    return instantiateCore(
      factory,
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    )
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`rn-scanner: cannot read ${String(wasmUrl)}`)
  return instantiateCore(factory, await response.arrayBuffer())
}
