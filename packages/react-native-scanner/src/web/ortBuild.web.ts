// Which build of ONNX Runtime Web this browser takes.

/** A build of ONNX Runtime: which of `WebFiles` is its WebAssembly, and which the worker's script with it. */
export interface OrtBuild {
  readonly wasm: 'ortWasm' | 'ortWasmJspi' | 'ortWasmCpu'
  readonly worker: 'worker' | 'workerJspi' | 'workerCpu'
  /** Its name in the diagnostics. */
  readonly name: 'jspi' | 'jsep' | 'cpu'
  /** The GPU's maker and family, as far as the browser tells them. */
  readonly gpu?: string
}

let ortBuild: Promise<OrtBuild> | null = null

/**
 * The smallest build of ONNX Runtime that uses what this browser has, picked once per page.
 *
 * `navigator.gpu` alone does not tell that there is WebGPU: it is there too on a phone whose GPU or
 * Android version the browser leaves out, and gives no adapter. With WebGPU, WebAssembly has to wait for
 * the GPU: a browser that lets it do so itself (JavaScript Promise Integration, `WebAssembly.Suspending`)
 * takes a build of little more than half the size.
 */
export function pickOrtBuild(): Promise<OrtBuild> {
  ortBuild ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null)
    if (!adapter) return { wasm: 'ortWasmCpu', worker: 'workerCpu', name: 'cpu' }
    // `info` is of 2024 (Chrome 127).
    const { vendor = '', architecture = '' } = adapter.info ?? {}
    const gpu = `${vendor} ${architecture}`.trim()
    const about = gpu ? { gpu } : {}
    return 'Suspending' in WebAssembly
      ? { wasm: 'ortWasmJspi', worker: 'workerJspi', name: 'jspi', ...about }
      : { wasm: 'ortWasm', worker: 'worker', name: 'jsep', ...about }
  })()
  return ortBuild
}
