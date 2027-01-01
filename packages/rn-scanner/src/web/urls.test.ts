import { describe, expect, test } from 'bun:test'
import { absoluteUrls } from './urls'

describe('absoluteUrls', () => {
  const base = 'http://localhost:8083/some/page?tab=1'

  test("resolves Metro's root-relative asset URLs against the page", () => {
    const ort =
      '/assets/?unstable_path=.%2F..%2F..%2Fnode_modules%2Fonnxruntime-web%2Fdist/ort-wasm-simd-threaded.jsep.wasm'
    const files = {
      coreWasm: 'wasm/core.wasm',
      ortWasm: ort,
      ortWasmJspi: 'j',
      ortWasmCpu: '/cpu.wasm',
    }
    const r = absoluteUrls('/assets/model.onnx', files, base)
    expect(r.modelUrl).toBe('http://localhost:8083/assets/model.onnx')
    expect(r.files.coreWasm).toBe('http://localhost:8083/some/wasm/core.wasm')
    // The encoded query is kept as it is: the dev server decodes it.
    expect(r.files.ortWasm).toBe(`http://localhost:8083${ort}`)
    expect(r.files.ortWasmJspi).toBe('http://localhost:8083/some/j')
    expect(r.files.ortWasmCpu).toBe('http://localhost:8083/cpu.wasm')
  })

  test('keeps absolute URLs', () => {
    const files = {
      coreWasm: 'https://cdn.example/core.wasm',
      ortWasm: 'blob:http://x/1',
      ortWasmJspi: 'https://cdn.example/jspi.wasm',
      ortWasmCpu: 'https://cdn.example/cpu.wasm',
    }
    const r = absoluteUrls('data:application/octet-stream;base64,AA==', files, base)
    expect(r.files).toEqual(files)
    expect(r.modelUrl).toBe('data:application/octet-stream;base64,AA==')
  })

  test('rejects what cannot be parsed', () => {
    const files = { coreWasm: 'a', ortWasm: 'b', ortWasmJspi: 'c', ortWasmCpu: 'd' }
    expect(() => absoluteUrls('m', files, 'not a base')).toThrow()
  })
})
