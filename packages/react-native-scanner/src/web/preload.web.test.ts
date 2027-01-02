/// <reference types="bun" />
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { preloadDetector } from './preload.web'

const saved = { fetch: globalThis.fetch, location: globalThis.location }
const asked: { url: string; priority: unknown }[] = []
/** How many bodies were read to their end. */
let read = 0
beforeAll(() => {
  Object.assign(globalThis, {
    location: { href: 'https://example.test/app/' },
    fetch: async (url: string, init?: RequestInit) => {
      asked.push({ url, priority: init?.priority })
      let chunks = 3
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (chunks-- > 0) return controller.enqueue(new Uint8Array(1000))
            read++
            controller.close()
          },
        }),
      )
    },
  })
})
afterAll(() => {
  Object.assign(globalThis, saved)
})

test('downloads to the end only what this browser will use', async () => {
  // This one has no WebGPU.
  await preloadDetector({
    modelPath: '/model.onnx',
    web: {
      coreWasm: 'core.wasm',
      ortWasm: 'ort.wasm',
      ortWasmJspi: 'ort-jspi.wasm',
      ortWasmCpu: 'ort-cpu.wasm',
      worker: 'worker.txt',
      workerJspi: 'worker-jspi.txt',
      workerCpu: 'worker-cpu.txt',
    },
  })
  const AT = 'https://example.test/app/'
  expect(asked).toEqual(
    [
      'https://example.test/model.onnx',
      `${AT}core.wasm`,
      `${AT}worker-cpu.txt`,
      `${AT}ort-cpu.wasm`,
    ].map((url) => ({ url, priority: 'low' })),
  )
  expect(read).toBe(4)
})
