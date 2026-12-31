// Where the time of a model goes on an Android phone, operator by operator, over adb: ONNX
// Runtime's own profiler with the native module's session settings, and no app around it
// (tools/benchmark/native/ort_profile.cpp).
//
//   bun tools/benchmark/src/profile.ts --serial <adb serial> --model <model package>
//     [--runs 60] [--gap 100]
//
// Needs the Android build of the example first (it extracts ONNX Runtime's AAR, hash-checked, into
// packages/rn-scanner/android/build/onnxruntime), the NDK (ANDROID_NDK_HOME, or the newest one in
// ANDROID_HOME), and `bun run wasm:build`. Writes
// `tools/benchmark/results/device/<phone>-<model>-operators.json`. Leaves nothing on the phone.
//
// The process is a shell's, not an app's with the camera running: read the shares, and compare its
// `inferMs` with the app's (device.ts) before reading the milliseconds.

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { detectorModel } from 'rn-scanner/src/detectorModel'
import { parseManifest } from 'rn-scanner/src/manifest'
import { loadCore } from 'rn-scanner/src/web/loadCore'
import { renderScene } from './synthetic'

const { values: args } = parseArgs({
  options: {
    serial: { type: 'string' },
    model: { type: 'string' },
    runs: { type: 'string', default: '60' },
    gap: { type: 'string', default: '100' },
  },
})
const [runs, gapMs] = [Number(args.runs), Number(args.gap)]
if (!args.serial || !args.model || !(runs > 0) || !(gapMs >= 0)) {
  console.error(
    'Usage: bun tools/benchmark/src/profile.ts --serial <adb serial> --model <model package> [--runs N] [--gap ms]',
  )
  process.exit(2)
}
const serial = args.serial
const root = fileURLToPath(new URL('../../../', import.meta.url))
const adb = (...cmd: string[]) =>
  execFileSync('adb', ['-s', serial, ...cmd], { encoding: 'utf8', maxBuffer: 1 << 28 })
/** `value` as one word for the phone's shell, which parses the command `adb shell` sends. */
const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/** The newest NDK of the Android SDK, or the one the environment names. */
function ndk(): string {
  if (process.env.ANDROID_NDK_HOME) return process.env.ANDROID_NDK_HOME
  const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk')
  const newest = readdirSync(join(sdk, 'ndk')).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  )
  return join(sdk, 'ndk', newest.at(-1) as string)
}

/** Scenes the runs go through, as the detector feeds them to the model. */
const SCENES = 10
/** API level of the build: the example app's lowest. */
const API = 24
const PHONE_DIR = '/data/local/tmp/rnscanner-profile'

const ort = join(root, 'packages/rn-scanner/android/build/onnxruntime')
if (!existsSync(ort)) {
  console.error(`No ONNX Runtime in ${ort}: build the example app for Android first`)
  process.exit(1)
}
const work = mkdtempSync(join(tmpdir(), 'rnscanner-profile-'))
const host = join(ndk(), 'toolchains/llvm/prebuilt')
const toolchain = join(host, readdirSync(host)[0] as string)
execFileSync(
  join(toolchain, `bin/aarch64-linux-android${API}-clang++`),
  [
    ...['-std=c++20', '-O2', '-Wall', '-Wextra', '-Werror', '-static-libstdc++'],
    ...['-isystem', join(ort, 'headers'), join(root, 'tools/benchmark/native/ort_profile.cpp')],
    ...['-L', join(ort, 'jni/arm64-v8a'), '-lonnxruntime', '-o', join(work, 'ort_profile')],
  ],
  { stdio: 'inherit' },
)

const manifest = parseManifest(JSON.parse(readFileSync(join(args.model, 'manifest.json'), 'utf8')))
const { input } = detectorModel(manifest)
const core = await loadCore()
const tensors = Array.from({ length: SCENES }, (_, seed) => {
  const { data, width, height } = renderScene(seed, 'page').pixels
  return core.preprocessRgba(data, width, height, input).tensor
})
writeFileSync(
  join(work, 'inputs.f32'),
  Buffer.concat(tensors.map((t) => Buffer.from(t.buffer, t.byteOffset, t.byteLength))),
)

interface Answer {
  p50: number
  p95: number
  profiledP50: number
  profile: string
  warmup: number
}
/** One event of ONNX Runtime's profile; `dur` in microseconds. */
interface Event {
  cat: string
  name: string
  dur: number
  ts: number
  args?: { op_name?: string }
}

let answer: Answer
let events: Event[]
adb('shell', `rm -rf ${PHONE_DIR}; mkdir -p ${PHONE_DIR}`)
try {
  const files = [
    join(work, 'ort_profile'),
    join(work, 'inputs.f32'),
    join(ort, 'jni/arm64-v8a/libonnxruntime.so'),
    resolve(args.model, manifest.file),
  ]
  for (const f of files) adb('push', f, `${PHONE_DIR}/`)
  answer = JSON.parse(
    adb(
      'shell',
      `cd ${PHONE_DIR} && chmod +x ort_profile && LD_LIBRARY_PATH=. ./ort_profile ${quoted(basename(manifest.file))} ${quoted(manifest.input.name)} inputs.f32 ${runs} ${gapMs} profile`,
    ),
  )
  events = JSON.parse(adb('shell', `cat ${PHONE_DIR}/${answer.profile}`))
} finally {
  adb('shell', `rm -rf ${PHONE_DIR}`)
}

// Each run is one `model_run` event, and its operators the `_kernel_time` events inside it.
const all = events
  .filter((e) => e.cat === 'Session' && e.name === 'model_run')
  .sort((a, b) => a.ts - b.ts)
const measured = all.slice(answer.warmup)
const kernels = events
  .filter((e) => e.cat === 'Node' && e.name.endsWith('_kernel_time'))
  .sort((a, b) => a.ts - b.ts)
const from = (measured[0] as Event).ts
const counted = kernels.filter((e) => e.ts >= from)

/** The part of a DocAligner network a node belongs to, by its name; null when the name tells none. */
function partOf(name: string): string | null {
  const path = name.split('/').filter(Boolean)
  const i = path.findIndex((p) => /^(stem|stages|block|heatmap_reg)[_.]?\d*$/.test(p))
  const p = i >= 0 ? (path[i] as string) : ''
  if (p.startsWith('stem')) return 'stem'
  if (p.startsWith('stages')) return p
  if (p.startsWith('block')) return `neck.${p.slice(6)}`
  if (p.startsWith('heatmap_reg')) return 'head'
  return null
}

// A node ONNX Runtime made by fusing others (Gelu) has no path in its name. Nodes run one after
// another, so it belongs where the one before it does.
const parts = new Map<Event, string>()
let part = 'other'
for (const e of counted) {
  part = partOf(e.name) ?? part
  parts.set(e, part)
}

/** Milliseconds per run by `key`, largest first. */
function perRun(key: (e: Event) => string): Record<string, { ms: number; nodes: number }> {
  const sums = new Map<string, { us: number; names: Set<string> }>()
  for (const e of counted) {
    const k = key(e)
    const s = sums.get(k) ?? { us: 0, names: new Set() }
    s.us += e.dur
    s.names.add(e.name)
    sums.set(k, s)
  }
  return Object.fromEntries(
    [...sums]
      .sort((a, b) => b[1].us - a[1].us)
      .map(([k, s]) => [
        k,
        { ms: Number((s.us / 1000 / measured.length).toFixed(3)), nodes: s.names.size },
      ]),
  )
}
const nodeName = (e: Event) => e.name.replace(/_kernel_time$/, '')
const round = (v: number) => Number(v.toFixed(2))
const kernelMs = counted.reduce((sum, e) => sum + e.dur, 0) / 1000 / measured.length
const report = {
  device: {
    model: adb('shell', 'getprop', 'ro.product.model').trim(),
    android: adb('shell', 'getprop', 'ro.build.version.release').trim(),
  },
  provider: manifest.id,
  version: manifest.version,
  runs: measured.length,
  gapMs,
  // The whole run without the profiler, and its median with it.
  inferMs: { p50: round(answer.p50), p95: round(answer.p95) },
  profiledP50: round(answer.profiledP50),
  // Mean per run inside operators; the rest of a run is ONNX Runtime between them.
  kernelMs: round(kernelMs),
  runMs: round(measured.reduce((sum, e) => sum + e.dur, 0) / 1000 / measured.length),
  byOperator: perRun((e) => e.args?.op_name ?? 'unknown'),
  byPart: perRun((e) => parts.get(e) as string),
  // The slowest single nodes.
  slowest: Object.fromEntries(Object.entries(perRun(nodeName)).slice(0, 20)),
  date: new Date().toISOString().slice(0, 10),
}
const dir = join(root, 'tools/benchmark/results/device')
mkdirSync(dir, { recursive: true })
const path = join(dir, `${report.device.model}-${manifest.id}-operators.json`)
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
writeFileSync(join(work, 'profile.json'), JSON.stringify(events))
console.log(`Wrote ${path} (the whole profile: ${join(work, 'profile.json')})`)
