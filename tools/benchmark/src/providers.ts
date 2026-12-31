// Generates docs/PROVIDERS.md and its two charts (docs/providers-sizes.svg, docs/providers-cut.svg)
// from the committed results (tools/benchmark/results), the model packages' manifests and two
// hand-written files: tools/benchmark/models.json (names, published numbers) and
// tools/benchmark/third-party.json. Every number on the page comes from one of those files.
//
//   bun run providers:report           # writes the page and the charts
//   bun run providers:report --check   # exits 1 when a committed file differs from the generated one
//
// The Markdown is passed through `bun fmt` before it is written or compared, so the page is what
// the formatter would leave. The charts are plain SVG, written by hand (no dependency).

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rankSpreads, wilson } from './metrics'
import { READABLE_CER } from './reading'
import type { BenchSummary } from './run'
import { SOURCES } from './sources'
import type { SpeedSummary } from './speed'
import { type Part, RIGHT_JI, type StandardSummary } from './standard'
import { CUT_SHARES, SIZES } from './sweeps'
import { EMPTY_SEEDS } from './synthetic'

// A path, not `URL.pathname`, which keeps escapes such as `%20` for a space.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** One entry of tools/benchmark/models.json. */
interface ModelFacts {
  id: string
  name: string
  fileFrom: string
  smartdocInTraining: string
  /** What the model's authors say about the standard run's sets; a set that is absent: not listed. */
  seen: Partial<Record<Part, string>>
  published: { name: string; smartdocJI: number; gflops: number } | null
}

/** One entry of tools/benchmark/third-party.json. */
interface ThirdParty {
  name: string
  kind: string
  platforms: string
  license: string
  link: string
  howToPlugIn: string
  published: { what: string; source: string }[]
}

/** A device run of tools/benchmark/src/device.ts (the fields the page reads). */
interface DeviceRun {
  device: { model: string; android: string }
  detectionsPerS: number
  inferMs: { p50: number; p95: number }
  totalMs: { p50: number; p95: number }
  memory: { pssKb: { p50: number } }
}

/** Everything the page is made from. */
export interface Inputs {
  defaultId: string
  docalignerSource: string
  docalignerTrainingSource: string
  models: {
    facts: ModelFacts
    manifest: {
      sha256: string
      license: { code: string; weights: string }
      trainingData: string
      input: { width: number; height: number; resize: string }
      output: { kind: string }
    }
    npm: string
    results: Partial<Record<BenchSummary['dataset'], BenchSummary>>
    standard: StandardSummary | null
    device: DeviceRun | null
  }[]
  speed: SpeedSummary | null
  thirdParty: { checked: string; providers: ThirdParty[] }
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

/**
 * Reads every input from the repository.
 *
 * @throws when a model package has no entry in models.json, or a model has device runs of more than
 *   one phone.
 */
export function loadInputs(): Inputs {
  const bench = join(ROOT, 'tools/benchmark')
  const results = join(bench, 'results')
  const list = readJson<{
    default: string
    models: ModelFacts[]
    docalignerSource: string
    docalignerTrainingSource: string
  }>(join(bench, 'models.json'))
  const packages = readdirSync(join(ROOT, 'packages/models')).sort()
  const listed = new Set(list.models.map((m) => m.id))
  const missing = packages.filter((p) => !listed.has(p))
  if (missing.length > 0) throw new Error(`models.json has no entry for ${missing.join(', ')}`)
  const deviceDir = join(results, 'device')
  const deviceFiles = readdirSync(deviceDir)
  const models = list.models.map((facts) => {
    const dir = join(ROOT, 'packages/models', facts.id)
    const manifest = readJson<Inputs['models'][number]['manifest']>(join(dir, 'manifest.json'))
    const npm = readJson<{ name: string }>(join(dir, 'package.json')).name
    const runs: Inputs['models'][number]['results'] = {}
    for (const dataset of ['smartdoc15-ch1', 'synthetic', 'sizes', 'cut'] as const) {
      const path = join(results, `${facts.id}-${dataset}.json`)
      if (existsSync(path)) runs[dataset] = readJson<BenchSummary>(path)
    }
    const standardPath = join(results, `${facts.id}-standard.json`)
    const standard = existsSync(standardPath) ? readJson<StandardSummary>(standardPath) : null
    // `<phone>-<model id>.json`; soak and labeled runs end otherwise. Two of them are two phones'.
    const [deviceFile, second] = deviceFiles.filter((f) => f.endsWith(`-${facts.id}.json`))
    if (second) throw new Error(`device runs of two phones: ${deviceFile} and ${second}`)
    const device = deviceFile ? readJson<DeviceRun>(join(deviceDir, deviceFile)) : null
    return { facts, manifest, npm, results: runs, standard, device }
  })
  const speedPath = join(results, 'speed-mac.json')
  return {
    defaultId: list.default,
    docalignerSource: list.docalignerSource,
    docalignerTrainingSource: list.docalignerTrainingSource,
    models,
    speed: existsSync(speedPath) ? readJson<SpeedSummary>(speedPath) : null,
    thirdParty: readJson(join(bench, 'third-party.json')),
  }
}

// ---------------------------------------------------------------------------------------------
// Page

const NA = 'not measured'
const pct = (n: number, of: number) => `${Math.round((100 * n) / of)} %`
const ji = (v: number) => v.toFixed(3)
const table = (head: string[], rows: string[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n')

/** The groups of a `cut` summary (keys `<share> <size>`) with `share` beyond the frame. */
function cutGroups(cut: BenchSummary | undefined, share: number) {
  const groups = Object.entries(cut?.groups ?? {}).flatMap(([k, g]) =>
    k.startsWith(`${share} `) ? [g] : [],
  )
  return { groups, frames: groups.reduce((a, g) => a + g.frames, 0) }
}

/** The standard run: the models in the order of the real photos, with the ranks they may have. */
function standardSection(inp: Inputs, label: (m: Inputs['models'][number]) => string): string[] {
  const runs = inp.models.flatMap((m) => (m.standard ? [{ m, run: m.standard }] : []))
  if (runs.length === 0) return ['## Standard benchmark', '', 'No results.', '']
  const scored = ({ run }: (typeof runs)[number], part: Part) => {
    const p = run.parts[part]
    if (!p) throw new Error(`${run.provider}-standard.json: no ${part}`)
    return p
  }
  const right = (r: (typeof runs)[number], part: Part) => {
    const p = scored(r, part)
    if (p.right === undefined) throw new Error(`${r.run.provider}-standard.json: no ${part}`)
    return { k: p.right, n: p.pictures, interval: wilson(p.right, p.pictures) }
  }
  runs.sort((a, b) => right(b, 'rwmd').k - right(a, 'rwmd').k)
  // A reading error is only comparable within one version of the program that read the page.
  const readers = new Set(runs.map(({ run }) => run.tesseract))
  if (readers.size > 1) {
    throw new Error(
      `the standard runs used Tesseract ${[...readers].join(' and ')}: run all the models again`,
    )
  }
  const ranks = rankSpreads(runs.map((r) => right(r, 'rwmd').interval))
  const share = (r: (typeof runs)[number], part: Part) => {
    const { k, n, interval } = right(r, part)
    return `${pct(k, n)} (${interval.map((v) => Math.round(100 * v)).join(' to ')})`
  }
  const [first] = runs as [(typeof runs)[number]]
  const parts = first.run.parts
  const n = (part: Part) => parts[part]?.pictures ?? 0
  const list = (part: Part) => {
    const s = SOURCES[part as keyof typeof SOURCES]
    return `- **${s.title}** (${n(part)}): ${s.what}. ${s.license}. <${s.home}>`
  }
  const seen = (m: Inputs['models'][number], part: Part) => m.facts.seen[part] ?? 'not listed'
  return [
    '## Standard benchmark',
    '',
    `The same ${first.run.pictures.toLocaleString('en-US')} pictures for every model: a fixed part of five public photo sets and of the synthetic set (\`bun run bench\`; [how it works](../tools/benchmark/README.md#standard-run)). A page is right when its JI, the overlap with the true page once the perspective is removed, is ${RIGHT_JI} or more. In brackets, the 95 % confidence interval. The order is that of the real photos; models whose intervals overlap there share ranks.`,
    '',
    table(
      [
        'Rank',
        'Package',
        `Real photos: right`,
        'Identity cards: right',
        'SmartDoc 2015: right',
        'Synthetic: right',
        `Readable after straightening, of ${n('smartdoc15-ch2')}`,
        `False positives, of ${n('open-images') + n('synthetic-empty')}`,
      ],
      runs.map((r, i) => {
        const [best, worst] = ranks[i] as [number, number]
        const p = r.run.parts
        return [
          best === worst ? `${best}` : `${best} to ${worst}`,
          label(r.m),
          share(r, 'rwmd'),
          share(r, 'midv2020'),
          share(r, 'smartdoc15-ch1'),
          share(r, 'synthetic'),
          `${p['smartdoc15-ch2']?.readable ?? NA}`,
          `${scored(r, 'open-images').found + scored(r, 'synthetic-empty').found}`,
        ]
      }),
    ),
    '',
    `Readable: read by Tesseract ${first.run.tesseract} with at most ${Math.round(100 * READABLE_CER)} % of wrong letters. False positives: a page reported in a picture that has none; fewer is better.`,
    '',
    'Whether the models learned from these sets, as their authors say:',
    '',
    table(
      ['Package', SOURCES.rwmd.title, SOURCES.midv2020.title, SOURCES['smartdoc15-ch1'].title],
      runs.map(({ m }) => [
        label(m),
        seen(m, 'rwmd'),
        seen(m, 'midv2020'),
        seen(m, 'smartdoc15-ch1'),
      ]),
    ),
    '',
    'The photo sets, with the pictures taken from each:',
    '',
    ...(['rwmd', 'midv2020', 'smartdoc15-ch1', 'smartdoc15-ch2', 'open-images'] as const).map(list),
    '',
  ]
}

/**
 * Refuses inputs that would put something wrong on the page without a sign of it.
 *
 * @throws when a result was measured on another model file than the manifest pins, the device runs
 *   come from more than one phone, or there are more models than the charts have colors.
 */
function checkInputs(inp: Inputs): void {
  for (const m of inp.models) {
    for (const r of [...Object.values(m.results), m.standard]) {
      if (r && r.modelSha256 !== m.manifest.sha256) {
        throw new Error(
          `${m.facts.id}: a result was measured on the model file ${r.modelSha256}, the manifest gives ${m.manifest.sha256}: run it again`,
        )
      }
    }
  }
  const phones = new Set(inp.models.flatMap((m) => (m.device ? [m.device.device.model] : [])))
  if (phones.size > 1) {
    throw new Error(`the page names one phone, the device runs are of ${[...phones].join(' and ')}`)
  }
  // A further series would have no color and no marker: an invisible line.
  if (inp.models.length > COLORS.length) {
    throw new Error(
      `${inp.models.length} models, ${COLORS.length} chart colors: add one to COLORS and MARKERS`,
    )
  }
}

/**
 * The page's Markdown, before formatting.
 *
 * @throws when the inputs would put something wrong on the page (`checkInputs`), or lack a part.
 */
export function renderPage(inp: Inputs): string {
  checkInputs(inp)
  const def = inp.models.find((m) => m.facts.id === inp.defaultId)
  if (!def) throw new Error(`default model ${inp.defaultId} is not in models.json`)
  const label = (m: Inputs['models'][number]) =>
    `[\`${m.facts.id}\`](../packages/models/${m.facts.id})${m === def ? ' (default)' : ''}`
  const out: string[] = []
  out.push(
    '<!-- Generated by `bun run providers:report` (tools/benchmark/src/providers.ts) from tools/benchmark/results, the model manifests, tools/benchmark/models.json and tools/benchmark/third-party.json. Do not edit by hand. -->',
    '',
    '# Detector providers',
    '',
    "A detector provider is a model package in `packages/models/`: its manifest and an ONNX file, run by the same C++ core on iOS, Android and the web. An app keeps the default or passes another package's manifest and model to the detector; the API is the same for all. Every number below comes from a JSON file a script in this repository wrote (`tools/benchmark`, see its README), except where a number is marked as its authors' or vendor's.",
    '',
    '## Model packages',
    '',
    table(
      ['Package', 'Model', 'Output', 'Input', 'License (code / weights)', 'File', 'npm package'],
      inp.models.map((m) => {
        const bytes = inp.speed?.models[m.facts.id]?.fileBytes
        return [
          label(m),
          m.facts.name,
          `\`${m.manifest.output.kind}\``,
          `${m.manifest.input.width}x${m.manifest.input.height}, ${m.manifest.input.resize}`,
          `${m.manifest.license.code} / ${m.manifest.license.weights}`,
          `${bytes ? `${(bytes / 1e6).toFixed(1)} MB, ` : ''}from ${m.facts.fileFrom}`,
          `\`${m.npm}\` (not published yet)`,
        ]
      }),
    ),
    '',
    "To use one, add its package, run `bun run fetch` in it (the file is downloaded from the manifest's `url` and checked by sha256), and give its manifest and model file to the detector as the README's [Install](../README.md#install) shows for the default. Adding a model of your own: [ADDING-A-MODEL.md](ADDING-A-MODEL.md).",
    '',
  )

  out.push(...standardSection(inp, label))

  out.push('## Accuracy', '')
  out.push(
    "Measured with the library's pipeline (WebAssembly core, `onnxruntime-web`); the native platforms run the same core and model. SmartDoc 2015 Challenge 1 is real video of printed pages, but it is not new to any model here: DocAligner used it for its own testing and lists it with its training data, and DocQuadNet trained on part of it. The synthetic set (1000 pages, 200 scenes with no page) is procedural and nobody trained on it. Mean JI is the Jaccard index of SmartDoc's protocol, a missed page counting 0; corner error is in % of the image diagonal.",
    '',
  )
  out.push(
    table(
      [
        'Package',
        'SmartDoc: mean JI',
        'Synthetic: found',
        'Synthetic: mean JI',
        'Synthetic: corner error p50 / p95',
        'Synthetic: pages found in 200 scenes with none',
      ],
      inp.models.map((m) => {
        const s = m.results['smartdoc15-ch1']
        const y = m.results.synthetic
        // The page states the whole synthetic set; a run on one scene in N has fewer empty scenes.
        if (y && y.every !== 1) {
          throw new Error(
            `${m.facts.id}-synthetic.json is a run with --every ${y.every}; the page needs the whole set`,
          )
        }
        const empty = EMPTY_SEEDS.count
        return [
          label(m),
          s
            ? `${s.meanJI.toFixed(4)} (${s.frames} frames${s.every > 1 ? `, one in ${s.every}` : ''})`
            : NA,
          y ? `${y.found} of ${y.frames} (${pct(y.found, y.frames)})` : NA,
          y ? ji(y.meanJI) : NA,
          y && y.cornerErrPct.p50 !== null && y.cornerErrPct.p95 !== null
            ? `${y.cornerErrPct.p50.toFixed(2)} % / ${y.cornerErrPct.p95.toFixed(2)} %`
            : NA,
          y && y.falsePositiveRate !== null ? `${Math.round(y.falsePositiveRate * empty)}` : NA,
        ]
      }),
    ),
    '',
  )

  out.push('## Large pages', '')
  out.push(
    "The `sizes` dataset: the same synthetic scenes with the page centered at six sizes (its area over the frame's), upright (seeds 0 to 59, turned 3 or 183 degrees, tilted 5 degrees) or tilted 20 degrees (seeds 60 to 79). A page too large for the 3:4 frame at a size (a 3:1 receipt) is left out there, so larger sizes have fewer frames. Found: the detector reported a page.",
    '',
    '![Pages found against page size, one line per model, upright and tilted](providers-sizes.svg)',
    '',
  )
  for (const pose of ['upright', 'tilted'] as const) {
    const sample = inp.models.find((m) => m.results.sizes)?.results.sizes
    if (!sample?.groups) {
      out.push(`No \`sizes\` results.`, '')
      break
    }
    const frames = (size: number) => sample.groups?.[`${pose} ${size}`]?.frames ?? 0
    out.push(
      `${pose === 'upright' ? 'Upright' : 'Tilted 20 degrees'}: found (mean JI).`,
      '',
      table(
        ['Package', ...SIZES.map((s) => `${s} (${frames(s)})`)],
        inp.models.map((m) => [
          label(m),
          ...SIZES.map((s) => {
            const g = m.results.sizes?.groups?.[`${pose} ${s}`]
            return g ? `${pct(g.found, g.frames)} (${ji(g.meanJI)})` : NA
          }),
        ]),
      ),
      '',
    )
  }

  out.push('## Pages cut by the frame', '')
  const cutSample = inp.models.find((m) => m.results.cut)?.results.cut
  const share = (s: number) => {
    const { groups, frames: n } = cutGroups(cutSample, s)
    const vis = groups.reduce((a, g) => a + (g.meanVisibleShare ?? 0) * g.frames, 0) / n
    return { n, vis }
  }
  out.push(
    `The \`cut\` dataset: pages at 0.2, 0.35 and 0.5 of the frame with ${CUT_SHARES.map((s) => `${Math.round(s * 100)} %`).join(' or ')} of their width or height beyond one side of the frame (the side changes with the seed). The library's guidance for such a frame (\`partial\`, \`too-close\`) needs a quad, so it only helps when the model still reports the page. JI is taken against the whole page, so it stays below the share in view.`,
    '',
    '![Pages found when part of the page is outside the frame, one pair of bars per model](providers-cut.svg)',
    '',
  )
  if (cutSample) {
    out.push(
      table(
        [
          'Package',
          ...CUT_SHARES.map((s) => {
            const { n, vis } = share(s)
            return `${Math.round(s * 100)} % beyond the frame (${n} pages, ${Math.round(vis * 100)} % of the area in view): found (mean JI)`
          }),
        ],
        inp.models.map((m) => [
          label(m),
          ...CUT_SHARES.map((s) => {
            const { groups, frames: n } = cutGroups(m.results.cut, s)
            if (groups.length === 0) return NA
            const found = groups.reduce((a, g) => a + g.found, 0)
            const mji = groups.reduce((a, g) => a + g.meanJI * g.frames, 0) / n
            return `${found} of ${n} (${ji(mji)})`
          }),
        ]),
      ),
      '',
    )
  }

  out.push('## Speed and memory', '')
  const dev = inp.models.find((m) => m.device)?.device
  const speedDef = inp.speed?.models[inp.defaultId]?.inferMs.p50
  /** Inference on the Mac over the default model's; null when either was not measured. */
  const macRatio = (m: Inputs['models'][number]) => {
    const mac = inp.speed?.models[m.facts.id]?.inferMs.p50
    return mac && speedDef ? mac / speedDef : null
  }
  out.push(
    `Phone: ${dev ? `the example app's live screen for 120 s on a budget Android phone (${dev.device.model}, Android ${dev.device.android}), release build, from \`tools/benchmark/results/device/\`` : 'no device runs'}. Memory is the whole app's (PSS). Mac: inference per frame on ${inp.speed ? `${inp.speed.machine} (${inp.speed.power ?? 'power source not recorded'}), ${inp.speed.frames} synthetic frames, \`onnxruntime-web\` wasm with one thread (\`results/speed-mac.json\`)` : NA}, shown only as a ratio to the default model: a Mac, not a phone. iPhone: not measured.`,
    '',
    table(
      [
        'Package',
        'Phone: inference p50',
        'Phone: total p95',
        'Phone: detections/s',
        'Phone: memory p50',
        'Mac, not a phone: inference vs the default',
      ],
      inp.models.map((m) => {
        const d = m.device
        const ratio = macRatio(m)
        return [
          label(m),
          d ? `${Math.round(d.inferMs.p50)} ms` : NA,
          d ? `${Math.round(d.totalMs.p95)} ms` : NA,
          d ? d.detectionsPerS.toFixed(1) : NA,
          d ? `${Math.round(d.memory.pssKb.p50 / 1024)} MiB` : NA,
          ratio === null ? NA : `${ratio.toFixed(2)}x`,
        ]
      }),
    ),
    '',
  )
  // Models whose Mac ratio and phone ratio to the default fall on opposite sides of 1.
  const phoneDef = def.device?.inferMs.p50
  const flipped = inp.models.filter((m) => {
    const ratio = macRatio(m)
    if (!m.device || ratio === null || !phoneDef || m === def) return false
    return Math.sign(ratio - 1) !== Math.sign(m.device.inferMs.p50 / phoneDef - 1)
  })
  if (flipped.length > 0) {
    out.push(
      `The Mac's ratios do not carry over to the phone as they are: ${flipped.map((m) => `\`${m.facts.id}\``).join(', ')} ${flipped.length === 1 ? 'is' : 'are'} faster than the default on one and slower on the other.`,
      '',
    )
  }
  for (const m of inp.models) {
    const ratio = macRatio(m)
    if (m.device || ratio === null || ratio <= 2) continue
    out.push(
      `\`${m.facts.id}\` takes ${ratio.toFixed(2)} times the default model's inference time on the Mac. If the phone kept that ratio (not measured), it would run a few frames per second at most on the budget phone above: too slow for a live preview there; it suits still images.`,
      '',
    )
  }

  out.push('## Training data', '')
  out.push(
    table(
      ['Package', 'Training data (as its authors list it)', 'SmartDoc 2015 in training data'],
      inp.models.map((m) => [label(m), m.manifest.trainingData, m.facts.smartdocInTraining]),
    ),
    '',
    `DocAligner lists its datasets at ${inp.docalignerTrainingSource}.`,
    '',
  )

  out.push("## Published by the models' authors", '')
  out.push(
    `Their numbers, not this repository's: DocAligner's benchmark (${inp.docalignerSource}), SmartDoc 2015 overall Jaccard index with DocAligner's own post-processing. MakeACopy publishes no SmartDoc score for DocQuadNet-256.`,
    '',
    table(
      ['Package', 'Their name', 'Their SmartDoc JI', 'Their GFLOPs'],
      inp.models.flatMap((m) =>
        m.facts.published
          ? [
              [
                label(m),
                m.facts.published.name,
                m.facts.published.smartdocJI.toFixed(4),
                String(m.facts.published.gflops),
              ],
            ]
          : [],
      ),
    ),
    '',
    'DocAligner also lists a heatmap model on the LCNet050 backbone (their name LC050, JI 0.9826); `docaligner-lcnet050` holds their point-regression model, not that one.',
    '',
  )

  out.push('## Other scanners', '')
  out.push(
    `Scanners outside this repository, for comparison of how they plug in. They are not measured here and not ranked with the packages above; any number is the vendor's or authors' own, with its source. Read on ${inp.thirdParty.checked}.`,
    '',
    table(
      ['Name', 'Kind', 'Platforms', 'License', 'How it plugs in', 'Their published numbers'],
      inp.thirdParty.providers.map((p) => [
        `[${p.name}](${p.link})`,
        p.kind,
        p.platforms,
        p.license,
        p.howToPlugIn,
        p.published.length === 0
          ? 'None found'
          : p.published.map((n) => `${n.what} ([source](${n.source}))`).join('; '),
      ]),
    ),
    '',
  )
  return out.join('\n')
}

// ---------------------------------------------------------------------------------------------
// Charts

/**
 * Series colors, one per model in models.json's order (default first), in light and dark steps.
 * A categorical palette checked for color-vision deficiencies (adjacent pairs) on white and on
 * #0d1117; each series also has its own marker shape, so color is never the only cue.
 */
const COLORS: readonly [string, string][] = [
  ['#257de0', '#338ced'],
  ['#f47230', '#e76624'],
  ['#00b894', '#00a888'],
  ['#f2a600', '#d28e05'],
  ['#ee7fac', '#e24d8b'],
]
const MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross'] as const

/** The chart's colors by variable name, light and dark. */
const PAINT: Record<string, [string, string]> = {
  bg: ['#ffffff', '#0d1117'],
  ink: ['#1f2328', '#e6edf3'],
  muted: ['#59636e', '#9198a1'],
  grid: ['#d8dee4', '#30363d'],
  ...Object.fromEntries(COLORS.map((c, i) => [`s${i}`, c])),
}

/**
 * The `<style>` of a chart: its colors as variables, switched by the viewer's color scheme, over a
 * solid background, so the text is readable on any page. Each use also carries the light color
 * first, for renderers without CSS variables.
 */
function chartStyle(): string {
  const vars = (k: 0 | 1) =>
    Object.entries(PAINT)
      .map(([name, c]) => `--${name}:${c[k]}`)
      .join(';')
  return `<style>svg{${vars(0)}}@media (prefers-color-scheme:dark){svg{${vars(1)}}}text{font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:${PAINT.ink?.[0]};fill:var(--ink)}text.m{fill:${PAINT.muted?.[0]};fill:var(--muted)}.t{font-weight:600}</style>`
}

/**
 * Moves `fill="var(--x)"` and `stroke="var(--x)"` attributes into one `style` per element, with the
 * light color first: CSS variables are reliable in `style`, not in presentation attributes.
 */
function inlineVars(svg: string): string {
  return svg.replace(/<[a-z]+\b[^>]*>/g, (tag) => {
    const decls: string[] = []
    const rest = tag.replace(
      /\s(fill|stroke)="var\(--([a-z0-9]+)\)"/g,
      (_, prop: string, name: string) => {
        decls.push(`${prop}:${PAINT[name]?.[0]};${prop}:var(--${name})`)
        return ''
      },
    )
    if (decls.length === 0) return tag
    return rest.replace(/(\/?)>$/, ` style="${decls.join(';')}"$1>`)
  })
}

const f1 = (v: number) => Number(v.toFixed(1))

/** A marker of `shape` at x, y, filled with `color`, with a background ring. */
function marker(
  shape: (typeof MARKERS)[number],
  x: number,
  y: number,
  color: string,
  r = 4.5,
): string {
  const ring = `stroke="var(--bg)" stroke-width="1.5"`
  switch (shape) {
    case 'circle':
      return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="${color}" ${ring}/>`
    case 'square':
      return `<rect x="${f1(x - r)}" y="${f1(y - r)}" width="${2 * r}" height="${2 * r}" fill="${color}" ${ring}/>`
    case 'triangle':
      return `<path d="M${f1(x)} ${f1(y - r - 1)}L${f1(x + r + 0.5)} ${f1(y + r)}L${f1(x - r - 0.5)} ${f1(y + r)}Z" fill="${color}" ${ring}/>`
    case 'diamond':
      return `<path d="M${f1(x)} ${f1(y - r - 1)}L${f1(x + r + 1)} ${f1(y)}L${f1(x)} ${f1(y + r + 1)}L${f1(x - r - 1)} ${f1(y)}Z" fill="${color}" ${ring}/>`
    case 'cross':
      return `<path d="M${f1(x - r)} ${f1(y - r)}L${f1(x + r)} ${f1(y + r)}M${f1(x + r)} ${f1(y - r)}L${f1(x - r)} ${f1(y + r)}" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/>`
  }
}

/** The legend row: each model's marker and id, the default marked. */
function legend(inp: Inputs, x0: number, y: number, width: number): string {
  const parts: string[] = []
  const perRow = 3
  inp.models.forEach((m, i) => {
    const x = x0 + (i % perRow) * (width / perRow)
    const yy = y + Math.floor(i / perRow) * 20
    const c = `var(--s${i})`
    const isDef = m.facts.id === inp.defaultId
    parts.push(
      `<line x1="${x}" y1="${yy}" x2="${x + 22}" y2="${yy}" stroke="${c}" stroke-width="${isDef ? 3.5 : 2}"/>`,
      marker(MARKERS[i] as (typeof MARKERS)[number], x + 11, yy, c),
      `<text x="${x + 30}" y="${yy + 4}" font-size="12"${isDef ? ' class="t"' : ''}>${m.facts.id}${isDef ? ' (default)' : ''}</text>`,
    )
  })
  return parts.join('')
}

/** Pages found against page size, one line per model, upright and tilted side by side. */
function sizesChart(inp: Inputs): string {
  const W = 870
  const H = 420
  const panelW = 350
  const top = 124
  const plotH = 230
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pages found against page size for each model, upright and tilted 20 degrees">`,
    chartStyle(),
    `<rect width="${W}" height="${H}" fill="var(--bg)"/>`,
    `<text x="24" y="28" font-size="15" class="t">Pages found by page size (synthetic "sizes" set)</text>`,
    legend(inp, 24, 56, 660),
  ]
  ;(['upright', 'tilted'] as const).forEach((pose, p) => {
    const left = 64 + p * (panelW + 70)
    const X = (s: number) => left + ((s - 0.2) / 0.6) * panelW
    const Y = (v: number) => top + plotH - (v / 100) * plotH
    parts.push(
      `<text x="${left}" y="${top - 12}" font-size="13" class="t">${pose === 'upright' ? 'Upright' : 'Tilted 20°'}</text>`,
    )
    for (const v of [0, 25, 50, 75, 100]) {
      parts.push(
        `<line x1="${left}" y1="${f1(Y(v))}" x2="${left + panelW}" y2="${f1(Y(v))}" stroke="var(--grid)" stroke-width="1"/>`,
        `<text x="${left - 8}" y="${f1(Y(v) + 4)}" font-size="11" text-anchor="end" class="m">${v} %</text>`,
      )
    }
    for (const s of SIZES) {
      parts.push(
        `<text x="${f1(X(s))}" y="${top + plotH + 18}" font-size="11" text-anchor="middle" class="m">${s}</text>`,
      )
    }
    parts.push(
      `<text x="${left + panelW / 2}" y="${top + plotH + 38}" font-size="12" text-anchor="middle" class="m">Page area / frame area</text>`,
    )
    // The default model last, so its line is drawn on top.
    const order = inp.models
      .map((m, i) => ({ m, i }))
      .sort(
        (a, b) => Number(a.m.facts.id === inp.defaultId) - Number(b.m.facts.id === inp.defaultId),
      )
    for (const { m, i } of order) {
      const pts = SIZES.flatMap((s) => {
        const g = m.results.sizes?.groups?.[`${pose} ${s}`]
        return g ? [{ x: X(s), y: Y((100 * g.found) / g.frames) }] : []
      })
      if (pts.length === 0) continue
      const isDef = m.facts.id === inp.defaultId
      const c = `var(--s${i})`
      parts.push(
        `<polyline points="${pts.map((q) => `${f1(q.x)},${f1(q.y)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${isDef ? 3.5 : 2}" stroke-linejoin="round"/>`,
        ...pts.map((q) =>
          marker(MARKERS[i] as (typeof MARKERS)[number], q.x, q.y, c, isDef ? 5 : 4),
        ),
      )
    }
  })
  parts.push('</svg>')
  return `${inlineVars(parts.join('\n'))}\n`
}

/** Pages found when part of the page is outside the frame: per model, one bar per cut share. */
function cutChart(inp: Inputs): string {
  const W = 900
  const H = 330
  const left = 64
  const top = 70
  const plotH = 200
  const plotW = W - left - 40
  const groupW = plotW / inp.models.length
  const barW = 34
  const Y = (v: number) => top + plotH - (v / 100) * plotH
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of pages found when part of the page is outside the frame, for each model">`,
    chartStyle(),
    `<rect width="${W}" height="${H}" fill="var(--bg)"/>`,
    `<text x="24" y="28" font-size="15" class="t">Pages found when part of the page is outside the frame (synthetic "cut" set)</text>`,
    `<text x="24" y="48" font-size="12" class="m">Solid: ${Math.round((CUT_SHARES[0] as number) * 100)} % of the page beyond one side. Hatched: ${Math.round((CUT_SHARES[1] as number) * 100)} %.</text>`,
  ]
  for (const v of [0, 25, 50, 75, 100]) {
    parts.push(
      `<line x1="${left}" y1="${f1(Y(v))}" x2="${left + plotW}" y2="${f1(Y(v))}" stroke="var(--grid)" stroke-width="1"/>`,
      `<text x="${left - 8}" y="${f1(Y(v) + 4)}" font-size="11" text-anchor="end" class="m">${v} %</text>`,
    )
  }
  inp.models.forEach((m, i) => {
    const c = `var(--s${i})`
    const cx = left + groupW * (i + 0.5)
    const isDef = m.facts.id === inp.defaultId
    parts.push(
      `<pattern id="h${i}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--bg)"/><rect width="3" height="6" fill="${c}"/></pattern>`,
    )
    CUT_SHARES.forEach((s, k) => {
      const { groups, frames: n } = cutGroups(m.results.cut, s)
      const found = groups.reduce((a, g) => a + g.found, 0)
      const x = cx + (k === 0 ? -barW - 1 : 1)
      if (n === 0) {
        parts.push(
          `<text x="${f1(x + barW / 2)}" y="${f1(Y(0) - 6)}" font-size="11" text-anchor="middle" class="m">n/a</text>`,
        )
        return
      }
      const v = (100 * found) / n
      const y = Y(v)
      const h = Y(0) - y
      parts.push(
        `<rect x="${f1(x)}" y="${f1(y)}" width="${barW}" height="${f1(h)}" fill="${k === 0 ? c : `url(#h${i})`}" stroke="${c}" stroke-width="1.5"/>`,
        `<text x="${f1(x + barW / 2)}" y="${f1(y - 6)}" font-size="11" text-anchor="middle">${found}/${n}</text>`,
      )
    })
    parts.push(
      `<text x="${f1(cx)}" y="${top + plotH + 20}" font-size="12" text-anchor="middle"${isDef ? ' class="t"' : ''}>${m.facts.id}</text>`,
      isDef
        ? `<text x="${f1(cx)}" y="${top + plotH + 36}" font-size="11" text-anchor="middle" class="m">(default)</text>`
        : '',
    )
  })
  parts.push('</svg>')
  return `${inlineVars(parts.join('\n'))}\n`
}

// ---------------------------------------------------------------------------------------------
// Output

/** `markdown` as `bun fmt` leaves it (the repository's formatter settings). */
function formatMarkdown(markdown: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'providers-'))
  try {
    const file = join(dir, 'PROVIDERS.md')
    writeFileSync(file, markdown)
    const r = spawnSync('bun', ['fmt', '--no-script', file], { cwd: ROOT, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`bun fmt failed: ${r.stderr}`)
    return readFileSync(file, 'utf8')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The generated files, by path relative to the repository root. */
export function generate(inp: Inputs = loadInputs()): Record<string, string> {
  return {
    'docs/PROVIDERS.md': formatMarkdown(renderPage(inp)),
    'docs/providers-sizes.svg': sizesChart(inp),
    'docs/providers-cut.svg': cutChart(inp),
  }
}

/** The generated files that differ from the committed ones. */
export function outdated(files = generate()): string[] {
  return Object.entries(files)
    .filter(([path, text]) => {
      const full = join(ROOT, path)
      return !existsSync(full) || readFileSync(full, 'utf8') !== text
    })
    .map(([path]) => path)
}

if (import.meta.main) {
  const files = generate()
  if (process.argv.includes('--check')) {
    const stale = outdated(files)
    if (stale.length > 0) {
      console.error(
        `Out of date with the results: ${stale.join(', ')}. Run \`bun run providers:report\`.`,
      )
      process.exit(1)
    }
    console.log('docs/PROVIDERS.md and its charts are up to date.')
  } else {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(ROOT, path), text)
    console.log(`Wrote ${Object.keys(files).join(', ')}`)
  }
}
