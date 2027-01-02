// What ONNX Runtime's WebAssembly needs to run in Safari 17, which every browser of an iPhone with iOS 17 is.
// Measured on iPhones: with iOS 17.0 to 17.6 no model loads without this, with iOS 18.0 and 27 they all do.

/** The low half of an i64, as compilers write it: `i64.const 0xFFFFFFFF`, `i64.and`. */
const MASK = [0x42, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x83]
/** The same value of any i64, in as many bytes: `i64.const 32`, `i64.rotl`, `i64.const 32`, `i64.shr_u`, `nop`. */
const ROTATED = [0x42, 0x20, 0x89, 0x42, 0x20, 0x88, 0x01]

/**
 * Whether the browser of `userAgent` computes `i64.and(i64.load16_s(p), 0xFFFFFFFF)` wrong: Safari before 17.5 on
 * ARM64, whose optimizing compiler takes the signed load for one that clears the upper half of the register and
 * drops the mask (webkit.org/b/271866). ONNX Runtime has hashed its names so since 1.24, and then does not
 * find them (microsoft/onnxruntime#33426).
 *
 * A Safari whose version is not in `userAgent` counts as one: `withoutMasks` changes no result.
 */
export function dropsMasks(userAgent: string): boolean {
  if (!userAgent.includes('AppleWebKit/') || /Chrom(e|ium)\//.test(userAgent)) return false
  // An app of the home screen and Chrome for iOS give the system's version only.
  const version = /Version\/(\d+)\.(\d+)/.exec(userAgent) ?? /OS (\d+)_(\d+)/.exec(userAgent)
  if (!version) return true
  const [major, minor] = [Number(version[1]), Number(version[2])]
  return major < 17 || (major === 17 && minor < 5)
}

/**
 * Writes every mask of the low 32 bits in `wasm`, a WebAssembly file, as two operations that no version of
 * Safari joins into one. In place, as the new ones take the same bytes. A shift left and back does not do:
 * Safari 17 turns it into the mask.
 *
 * @returns how many it replaced.
 */
export function withoutMasks(wasm: Uint8Array): number {
  let replaced = 0
  for (let i = wasm.indexOf(0x42); i !== -1; i = wasm.indexOf(0x42, i + 1)) {
    if (!MASK.every((byte, k) => wasm[i + k] === byte)) continue
    wasm.set(ROTATED, i)
    replaced++
  }
  return replaced
}

// Pages of 64 KB: 1 GB, which iOS 17 gives, and 256 MB, if many reloads of the page have left it less. The
// default model takes 48 MB.
const SMALLER = [16384, 4096]

/**
 * Lets a shared `WebAssembly.Memory` be smaller than asked for when the browser refuses it. ONNX Runtime
 * reserves addresses for 4 GB, the most WebAssembly can have, whatever the model needs, and iOS 17 gives no
 * shared memory of 2 GB or more (`RangeError: Out of memory`).
 *
 * @returns puts the browser's own `WebAssembly.Memory` back.
 */
export function allowSmallerMemory(): () => void {
  const { Memory } = WebAssembly
  WebAssembly.Memory = new Proxy(Memory, {
    construct(target, [asked]: [WebAssembly.MemoryDescriptor]) {
      let refused: unknown
      const smaller = asked.shared ? SMALLER.filter((pages) => pages < (asked.maximum ?? 0)) : []
      for (const size of [asked, ...smaller.map((maximum) => ({ ...asked, maximum }))]) {
        try {
          return new target(size)
        } catch (e) {
          if (!(e instanceof RangeError)) throw e
          refused ??= e
        }
      }
      throw refused
    },
  })
  return () => {
    WebAssembly.Memory = Memory
  }
}
