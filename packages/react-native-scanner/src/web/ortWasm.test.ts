/// <reference types="bun" />
import { expect, spyOn, test } from 'bun:test'
import { compileWasm, startFromModule } from './ortWasm'

// The smallest WebAssembly module: the magic number and the version.
const EMPTY = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
const { signal } = new AbortController()

/** Compiles `body` from a server that sends it with the MIME type `type`. */
async function compiled(body: Uint8Array<ArrayBuffer>, type: string, status = 200) {
  const headers = { 'content-type': type }
  using server = Bun.serve({ port: 0, fetch: () => new Response(body, { status, headers }) })
  // Awaited: `using` closes the server when this function ends.
  return await compileWasm(server.url.href, signal)
}

test('compiles the file whatever MIME type the server gives it, streaming when it can', async () => {
  // Only the streaming compilation lets Chrome keep the compiled code: losing it breaks nothing else.
  const streaming = spyOn(WebAssembly, 'compileStreaming')
  try {
    expect(await compiled(EMPTY, 'application/octet-stream')).toBeInstanceOf(WebAssembly.Module)
    expect(streaming).toHaveBeenCalledTimes(0)
    expect(await compiled(EMPTY, 'application/wasm')).toBeInstanceOf(WebAssembly.Module)
    expect(streaming).toHaveBeenCalledTimes(1)
  } finally {
    streaming.mockRestore()
  }
})

test('a file that is not there, or is not WebAssembly, says so', async () => {
  await expect(compiled(EMPTY, 'text/html', 404)).rejects.toThrow('HTTP 404')
  const other = new Uint8Array([1, 2, 3, 4])
  for (const type of ['application/wasm', 'application/octet-stream']) {
    await expect(compiled(other, type)).rejects.toMatchObject({ code: 'wasm-failed' })
  }
})

test('only the instantiation without bytes gets the module, and only once', async () => {
  const { instantiate } = WebAssembly
  const module = await WebAssembly.compile(EMPTY)
  const env: Parameters<typeof startFromModule>[0] = {}
  startFromModule(env, module)
  // The core, which loads at the same time.
  expect((await WebAssembly.instantiate(EMPTY)).module).not.toBe(module)
  const bytes = new Uint8Array(env.wasmBinary as ArrayBuffer)
  expect((await WebAssembly.instantiate(bytes)).module).toBe(module)
  expect(WebAssembly.instantiate).toBe(instantiate)
})
