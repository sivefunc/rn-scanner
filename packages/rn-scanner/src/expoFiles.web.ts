import { Asset } from 'expo-asset'
import type { WebFiles } from './detectorModel'

const url = (module: number) => Asset.fromModule(module).uri

/** See `expoFiles.ts`. */
export const webFiles: WebFiles | undefined = {
  coreWasm: url(require('../wasm/core.wasm')),
  worker: url(require('../wasm/worker.js.txt')),
  workerJspi: url(require('../wasm/worker-jspi.js.txt')),
  workerCpu: url(require('../wasm/worker-cpu.js.txt')),
  ortWasm: url(require('onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm')),
  ortWasmJspi: url(require('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm')),
  ortWasmCpu: url(require('onnxruntime-web/ort-wasm-simd-threaded.wasm')),
}
