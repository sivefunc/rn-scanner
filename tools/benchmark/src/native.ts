// Speed and memory of model files on the native ONNX Runtime of this Mac, on the CPU and with
// CoreML: the before and after of a change to a model file or to the session. Each run is its own
// process (tools/benchmark/native/ort_bench.cpp, the native module's session wrapper), and the runs
// take turns over several rounds, so a drift of the machine's speed hits all of them. Writes
// `tools/benchmark/results/native-<name>.json`.
//
//   bun tools/benchmark/src/native.ts --name mac --run before=<model.onnx> --run after=<model.onnx> \
//     --run after-coreml=<model.onnx>@coreml [--frames 40] [--gap 100] [--rounds 5]
//
// The first `--run` is the reference the others' output is compared with. These are a Mac's
// numbers, not a phone's. Run it with nothing else busy on the machine. Needs CMake, Ninja and
// `bun run wasm:build`.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { detectorModel } from 'rn-scanner/src/detectorModel'
import { parseManifest } from 'rn-scanner/src/manifest'
import { loadCore } from 'rn-scanner/src/web/loadCore'
import { percentile } from './metrics'
import { renderScene } from './synthetic'

/** What `ort_bench` prints. */
interface Sample {
  loadMs: number
  p50: number
  p95: number
  cpuMs: number
  peakMb: number
}

/** One `--run`: every number is the median over the rounds. */
export interface NativeRun {
  model: string
  modelSha256: string
  fileBytes: number
  /** What ran the model: `ort_bench` fails when CoreML was asked for and refused the model. */
  provider: 'cpu' | 'coreml'
  loadMs: number
  inferMs: { p50: number; p95: number }
  /** CPU time of the whole process per frame, all threads: what the model costs the CPU. */
  cpuMsPerFrame: number
  /** Peak resident memory of the process. */
  peakMemoryMb: number
  /** Largest absolute difference of a heatmap value from the first run's, over the scenes. */
  maxDifference: number
}

/** The committed result. */
export interface NativeSummary {
  machine: string
  os: string
  power: string | null
  /** macOS's Low Power Mode, which lowers the clock of the CPU. */
  lowPowerMode: boolean
  runtime: string
  threads: number
  frames: number
  gapMs: number
  rounds: number
  runs: Record<string, NativeRun>
  date: string
}

/** Synthetic scenes (page seeds 0..SCENES-1) the runs go through. */
const SCENES = 10

const { values: args } = parseArgs({
  options: {
    name: { type: 'string' },
    run: { type: 'string', multiple: true, default: [] },
    frames: { type: 'string', default: '40' },
    gap: { type: 'string', default: '100' },
    rounds: { type: 'string', default: '5' },
  },
})
const [frames, gapMs, rounds] = [args.frames, args.gap, args.rounds].map(Number) as [
  number,
  number,
  number,
]
const runs = args.run.map((text) => {
  const [, label, path, provider] = /^([a-z0-9-]+)=(.+?)(?:@(coreml|cpu))?$/.exec(text) ?? []
  return { label, path, provider: (provider ?? 'cpu') as NativeRun['provider'] }
})
if (
  !args.name ||
  !/^[a-z0-9-]+$/.test(args.name) ||
  runs.length === 0 ||
  runs.some((r) => !r.path) ||
  // A label names a run's samples and its output file.
  new Set(runs.map((r) => r.label)).size !== runs.length ||
  ![frames, rounds].every((n) => Number.isSafeInteger(n) && n > 0) ||
  !(Number.isSafeInteger(gapMs) && gapMs >= 0)
) {
  console.error(
    'Usage: bun tools/benchmark/src/native.ts --name <name> --run <label>=<model.onnx>[@coreml] ... (each label once) [--frames N] [--gap ms] [--rounds N]',
  )
  process.exit(2)
}

const root = fileURLToPath(new URL('../../../', import.meta.url))
const build = join(root, 'build-native', 'ort_bench')
mkdirSync(build, { recursive: true })
const cmake = (...a: string[]) =>
  execFileSync('cmake', a, { stdio: ['ignore', 'ignore', 'inherit'] })
cmake('-S', join(root, 'tools/benchmark/native'), '-B', build, '-G', 'Ninja')
cmake('--build', build)

// The scenes as the detector feeds them to the model, by the C++ core and the default manifest.
const manifestPath = join(root, 'packages/models/docaligner-fastvit-t8/manifest.json')
const { input } = detectorModel(parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8'))))
const core = await loadCore()
const tensors = Array.from({ length: SCENES }, (_, seed) => {
  const { data, width, height } = renderScene(seed, 'page').pixels
  return core.preprocessRgba(data, width, height, input).tensor
})
const inputs = join(build, 'inputs.f32')
writeFileSync(
  inputs,
  Buffer.concat(tensors.map((t) => Buffer.from(t.buffer, t.byteOffset, t.byteLength))),
)

const outputOf = (label: string) => join(build, `${label}.f32`)
const samples = new Map<string, Sample[]>(runs.map((r) => [r.label as string, []]))
for (let round = 0; round < rounds; round++) {
  for (let k = 0; k < runs.length; k++) {
    const r = runs[(round + k) % runs.length] as (typeof runs)[number]
    const line = execFileSync(
      join(build, 'ort_bench'),
      [
        resolve(r.path as string),
        r.provider,
        inputs,
        `${frames}`,
        `${gapMs}`,
        outputOf(r.label as string),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    )
    samples.get(r.label as string)?.push(JSON.parse(line))
  }
}

const floats = (path: string) => {
  const b = readFileSync(path)
  const expected = SCENES * 4 * 128 * 128 * 4
  if (b.byteLength !== expected) {
    throw new Error(`${path} has ${b.byteLength} bytes, expected ${expected}`)
  }
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
}
const reference = floats(outputOf(runs[0]?.label as string))
const maxDifference = (label: string) =>
  floats(outputOf(label)).reduce(
    (m, v, i) => Math.max(m, Math.abs(v - (reference[i] as number))),
    0,
  )

const round2 = (v: number) => Number(v.toFixed(2))
const pmset = (...a: string[]) => execFileSync('pmset', ['-g', ...a], { encoding: 'utf8' })
const summary: NativeSummary = {
  machine: cpus()[0]?.model ?? 'unknown',
  os: `${platform()} ${release()}`,
  power: /'([^']+)'/.exec(pmset('batt'))?.[1] ?? null,
  lowPowerMode: /lowpowermode\s+1/.test(pmset()),
  runtime: 'onnxruntime 1.31.1 for macOS (Microsoft release archive)',
  threads: 2,
  frames,
  gapMs,
  rounds,
  runs: Object.fromEntries(
    runs.map(({ label, path, provider }) => {
      const bytes = readFileSync(resolve(path as string))
      const s = samples.get(label as string) ?? []
      const median = (key: keyof Sample) =>
        round2(
          percentile(
            s.map((x) => x[key]),
            50,
          ),
        )
      return [
        label,
        {
          model: basename(path as string),
          modelSha256: createHash('sha256').update(bytes).digest('hex'),
          fileBytes: statSync(resolve(path as string)).size,
          provider,
          loadMs: median('loadMs'),
          inferMs: { p50: median('p50'), p95: median('p95') },
          cpuMsPerFrame: median('cpuMs'),
          peakMemoryMb: median('peakMb'),
          maxDifference: Number(maxDifference(label as string).toPrecision(3)),
        },
      ]
    }),
  ),
  date: new Date().toISOString().slice(0, 10),
}
const out = new URL(`../results/native-${args.name}.json`, import.meta.url)
writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify(summary, null, 2))
