/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test'
import { allowSmallerMemory, dropsMasks, withoutMasks } from './safari17'

const { Memory } = WebAssembly
afterEach(() => {
  WebAssembly.Memory = Memory
})

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS'
const WEBKIT = 'like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
test.each([
  [`${IPHONE} 17_3_1 ${WEBKIT} Version/17.3.1 Mobile/15E148 Safari/604.1`, true],
  [`${IPHONE} 16_4 ${WEBKIT} Version/16.4 Mobile/15E148 Safari/604.1`, true],
  [`${IPHONE} 17_5 ${WEBKIT} Version/17.5 Mobile/15E148 Safari/604.1`, false],
  // From iOS 26 on, Safari says iOS 18 and its own version.
  [`${IPHONE} 18_7 ${WEBKIT} Version/27.2 Mobile/15E148 Safari/604.1`, false],
  // Chrome for iOS, and a page opened from the home screen.
  [`${IPHONE} 17_1 ${WEBKIT} CriOS/150.0.0.0 Mobile/15E148 Safari/604.1`, true],
  [`${IPHONE} 17_1 ${WEBKIT} Mobile/15E148`, true],
  [`${IPHONE} 18_0 ${WEBKIT} Mobile/15E148`, false],
  // A Mac and an iPad say the same; Chrome on an iPad does not say the version.
  [`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15`, true],
  [`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/150 Version/18.1 Safari/605.1.15`, false],
  [`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/150 Safari/605.1.15`, true],
  [`${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36`, false],
  ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/92.0 Mobile Safari/537.36', false],
  ['Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0', false],
])('%s', (userAgent, expected) => {
  expect(dropsMasks(userAgent)).toBe(expected)
})

// (module (func (export "f") (param i64) (result i64)
//   (i64.and (local.get 0) (i64.const 0xFFFFFFFF))))
const LOW_HALF = [
  ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
  ...[1, 6, 1, 0x60, 1, 0x7e, 1, 0x7e],
  ...[3, 2, 1, 0],
  ...[7, 5, 1, 1, 0x66, 0, 0],
  ...[10, 13, 1, 11, 0, 0x20, 0, 0x42, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x83, 0x0b],
]

test('the low half without a mask is the same number', async () => {
  const wasm = new Uint8Array(LOW_HALF)
  expect(withoutMasks(wasm)).toBe(1)
  expect(withoutMasks(wasm)).toBe(0)
  const { instance } = await WebAssembly.instantiate(wasm)
  const f = instance.exports.f as (x: bigint) => bigint
  for (const x of [
    0n,
    1n,
    -1n,
    -1234n,
    0x7fffffffn,
    0x80000000n,
    -0x80000000n,
    0x123456789abcdefn,
  ]) {
    expect(f(x)).toBe(BigInt.asUintN(32, x))
  }
})

test("ONNX Runtime's own file still compiles without its masks", async () => {
  const path = Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.wasm', import.meta.dir)
  const wasm = await Bun.file(path).bytes()
  // None left would mean that a new version no longer hashes so, and this file can go.
  expect(withoutMasks(wasm)).toBeGreaterThan(0)
  expect(WebAssembly.validate(wasm)).toBe(true)
})

/** A `WebAssembly.Memory` that refuses what takes more than `limit` pages, and the sizes asked of it. */
function limited(limit: number) {
  const asked: (number | undefined)[] = []
  WebAssembly.Memory = class {
    constructor({ maximum }: WebAssembly.MemoryDescriptor) {
      asked.push(maximum)
      if ((maximum ?? 0) > limit) throw new RangeError('Out of memory')
    }
  } as unknown as typeof Memory
  return asked
}

test('a shared memory that is refused is asked for again, smaller', () => {
  for (const [limit, sizes] of [
    [65536, [65536]],
    [16384, [65536, 16384]],
    [5000, [65536, 16384, 4096]],
  ] as const) {
    const asked = limited(limit)
    allowSmallerMemory()
    new WebAssembly.Memory({ initial: 256, maximum: 65536, shared: true })
    expect(asked).toEqual([...sizes])
  }
})

test('the error is the browser’s when it gives none, and a memory that is not shared is asked for once', () => {
  const asked = limited(10)
  const own = WebAssembly.Memory
  const restore = allowSmallerMemory()
  expect(() => new WebAssembly.Memory({ initial: 1, maximum: 4096, shared: true })).toThrow(
    'Out of memory',
  )
  expect(() => new WebAssembly.Memory({ initial: 1, maximum: 65536 })).toThrow('Out of memory')
  expect(asked).toEqual([4096, 65536])
  restore()
  expect(WebAssembly.Memory).toBe(own)
})
