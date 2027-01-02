// ONNX Runtime's WebAssembly in the web worker (15 to 30 MB): compiled from its URL, so that a browser can
// keep the compiled code for the next visit, and handed to ONNX Runtime, which takes only bytes or a URL.

import type { Env } from 'onnxruntime-web'
import { scannerError } from '../errors'
import { connectionLost, download } from './download'
import { allowSmallerMemory, dropsMasks, withoutMasks } from './safari17'

/**
 * Compiles the WebAssembly file at `url`.
 *
 * Chrome keeps compiled code between visits only for `compileStreaming` and `instantiateStreaming` on
 * the response of a `fetch` (v8.dev/blog/wasm-code-caching), which need the exact MIME type
 * `application/wasm`. With another one the file is compiled from its bytes, and nothing is kept. So it is in a
 * Safari that needs them changed (`dropsMasks`).
 *
 * @throws (rejects) when the file cannot be fetched or is not WebAssembly, or when `signal` aborts.
 */
export async function compileWasm(url: string, signal: AbortSignal): Promise<WebAssembly.Module> {
  const response = await download(url, { signal })
  const type = response.headers.get('content-type')?.trim().toLowerCase()
  try {
    const masks = dropsMasks(navigator.userAgent)
    if (type === 'application/wasm' && !masks) return await WebAssembly.compileStreaming(response)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (masks) withoutMasks(bytes)
    return await WebAssembly.compile(bytes)
  } catch (e) {
    if (signal.aborted) throw e
    // A connection lost half way is the request's TypeError; a file that is not WebAssembly, a CompileError.
    throw e instanceof TypeError ? connectionLost(url, e) : scannerError(e, 'wasm-failed')
  }
}

/**
 * Makes ONNX Runtime start from `module`. Call it once, before its first session.
 *
 * `env.wasm` has no field for a compiled module. Giving it the URL instead would let it download the
 * file, but it starts only once, even when that fails: a lost connection would leave the worker without
 * a second try, and a wrong URL without its cause. So it gets no bytes, which no WebAssembly file is,
 * and the `WebAssembly.instantiate` it then calls answers with `module`. Changing that function reaches
 * only the detector's own worker, never the app's page. Until then its memory may also be smaller than it asks
 * for (`allowSmallerMemory`).
 */
export function startFromModule(
  env: Pick<Env.WebAssemblyFlags, 'wasmBinary'>,
  module: WebAssembly.Module,
): void {
  const { instantiate } = WebAssembly
  const ownMemory = allowSmallerMemory()
  type Imports = Parameters<typeof instantiate>[1]
  const answer = async (source: ArrayBuffer | ArrayBufferView | WebAssembly.Module, i: Imports) => {
    if (!('byteLength' in source)) return instantiate(source, i)
    if (source.byteLength > 0) return instantiate(source as ArrayBuffer, i)
    WebAssembly.instantiate = instantiate
    ownMemory()
    return { module, instance: await instantiate(module, i) }
  }
  WebAssembly.instantiate = answer as typeof instantiate
  env.wasmBinary = new ArrayBuffer(0)
}
