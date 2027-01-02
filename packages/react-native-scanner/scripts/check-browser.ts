// Checks the web detector in real browsers: `bun run web:check [--webgpu] <browser binary>...`
//
// The tests run the detector's code in Bun, with other builds of ONNX Runtime and no worker. Here it is the
// built worker (`bun run web:build`) in the browser, so a feature that an old browser lacks shows, also
// one that a new version of ONNX Runtime starts to need. Each browser opens the page twice with the same
// profile, headless: with the files' server running, then with it stopped and the kept copies stale.
//
// Without a GPU, as the machines of CI are. `--webgpu` (Chrome and Chromium) is for the two builds of ONNX
// Runtime that use one, each in turn and only with the server running. On Linux the GPU is SwiftShader, which
// runs on the CPU: half a minute or more for a visit.
//
// Needs `bun run wasm:build`, `bun run web:build` and the files of the two models in `MODELS`.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Point, Quad } from '../src/types'
import type { Report } from './browser-report'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
/** The default model, and the one it falls back on here. */
const MODELS = ['docaligner-fastvit-t8', 'docaligner-lcnet100'].map((name) =>
  at(`../../models/${name}/`),
)
const manifests = await Promise.all(
  MODELS.map((dir) => Bun.file(join(dir, 'manifest.json')).json()),
)
const [model = '', second = ''] = MODELS.map((dir, i) => join(dir, manifests[i].file))
/** The corners of the page on the photo, annotated by hand. */
const annotated: { width: number; height: number; quad: Quad } = (
  await Bun.file(at('../fixtures/annotations.json')).json()
)['notebook-on-desk.jpg']

/**
 * Goes before the worker's script, and makes the worker tell each time it has read a camera frame's own
 * planes. It falls back to drawing the frame without a word, and the corners are the same then.
 */
const TELL_PLANES = `if (typeof VideoFrame === 'function') {
  const { copyTo } = VideoFrame.prototype
  const read = new BroadcastChannel('planes-read')
  VideoFrame.prototype.copyTo = async function (...args) {
    const layout = await copyTo.apply(this, args)
    read.postMessage(null)
    return layout
  }
}
`

const built = await Bun.build({
  entrypoints: [at('./browser-page.web.ts')],
  target: 'browser',
  format: 'esm',
})
const script = await built.outputs[0]?.text()

/** The files an app serves to the detector, by the names the page asks for. */
const FILES: Record<string, string> = {
  'core.wasm': at('../wasm/core.wasm'),
  'worker.js.txt': at('../wasm/worker.js.txt'),
  'worker-jspi.js.txt': at('../wasm/worker-jspi.js.txt'),
  'worker-cpu.js.txt': at('../wasm/worker-cpu.js.txt'),
  'ort.wasm': Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm', at('.')),
  'ort-jspi.wasm': Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm', at('.')),
  'ort-cpu.wasm': Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.wasm', at('.')),
  'model.onnx': model,
  'second.onnx': second,
}

/** What the library finds in the browser, and so the build of ONNX Runtime it has to take. */
interface Setup {
  readonly name: string
  readonly webgpu: boolean
  /** JavaScript Promise Integration; the page hides it when false. */
  readonly jspi: boolean
  /** Of `FILES`, the only ONNX Runtime the browser may download, and its worker's script. */
  readonly build: string
  readonly worker: string
  /** That build's name in the diagnostics. */
  readonly told: string
}

const webgpu = process.argv.includes('--webgpu')
const SETUPS: Setup[] = webgpu
  ? [
      {
        name: 'WebGPU and JSPI',
        webgpu,
        jspi: true,
        build: 'ort-jspi.wasm',
        worker: 'worker-jspi.js.txt',
        told: 'jspi',
      },
      {
        name: 'WebGPU',
        webgpu,
        jspi: false,
        build: 'ort.wasm',
        worker: 'worker.js.txt',
        told: 'jsep',
      },
    ]
  : [
      {
        name: 'no GPU',
        webgpu,
        jspi: true,
        build: 'ort-cpu.wasm',
        worker: 'worker-cpu.js.txt',
        told: 'cpu',
      },
    ]

const GPU_FLAGS = [
  '--enable-unsafe-webgpu',
  ...(process.platform === 'linux'
    ? ['--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']
    : []),
]

/** Opens `url` in `browser` with the profile folder `profile`, until `report` settles. */
async function visit(browser: string, profile: string, url: string, report: Promise<Report>) {
  const firefox = basename(browser).toLowerCase().includes('firefox')
  const flags = firefox
    ? ['--headless', '--no-remote', '--profile', profile]
    : [
        // With a debugging port, or a Chromium of 2021 prints nothing and ends at once.
        '--headless',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        '--no-first-run',
        ...(webgpu ? GPU_FLAGS : ['--disable-gpu']),
        // Ubuntu lets only the browsers it knows create a sandbox; this one opens only this page.
        '--no-sandbox',
        // macOS would ask the user for the keychain.
        '--use-mock-keychain',
        '--password-store=basic',
      ]
  const running = Bun.spawn([browser, ...flags, url], { stdout: 'ignore', stderr: 'ignore' })
  const ended = running.exited.then((code): Report => ({ error: `it ended with code ${code}` }))
  const late = Bun.sleep(180_000).then((): Report => ({ error: 'no report in 3 minutes' }))
  try {
    return await Promise.race([report, ended, late])
  } finally {
    // The browser writes its cache a moment after the download.
    await Bun.sleep(1500)
    running.kill()
    await running.exited
  }
}

/** What is wrong in a report; empty when nothing is. */
function problems(report: Report, setup: Setup): string[] {
  if ('error' in report) return [report.error]
  const { width, height, quad } = annotated
  /** The largest distance to an annotated corner, as a share of the photo's diagonal. */
  const off = (found: Quad | null) =>
    found
      ? Math.max(
          ...found.map((p, i) => {
            const e = quad[i] as Point
            return Math.hypot((p.x - e.x) * width, (p.y - e.y) * height) / Math.hypot(width, height)
          }),
        )
      : Number.POSITIVE_INFINITY
  const { page } = report
  const told = `${setup.told} worker,model,core,onnxruntime,fallback`
  return [
    report.told === told ? '' : `the diagnostics told '${report.told}', not '${told}'`,
    (report.backend === 'webgpu') === webgpu ? '' : `the model ran on ${report.backend}`,
    off(report.still) < 0.03 ? '' : `still image: corners ${off(report.still)} off`,
    off(report.frame) < 0.03 ? '' : `camera frame: corners ${off(report.frame)} off`,
    off(report.planes) < 0.03 ? '' : `camera frame in YCbCr: corners ${off(report.planes)} off`,
    report.planesRead === false ? "the camera frame's own planes were not read" : '',
    report.empty === null ? '' : 'a page on the photo without one',
    page.bytes === page.width * page.height * 4 && page.width > 300
      ? ''
      : 'the page was not cut out',
  ].filter(Boolean)
}

async function check(browser: string, setup: Setup): Promise<boolean> {
  let report = Promise.withResolvers<Report>()
  let visits = 0
  const pages = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (pathname === '/report') {
        const found = (await request.json()) as Report
        // Firefox opens the page of the first visit again during the second, in the background and with
        // a cache of its own, for the picture of its new-tab page: that one has nothing kept.
        if (searchParams.get('visit') === String(visits)) report.resolve(found)
        return new Response()
      }
      if (pathname === '/') {
        const html = '<!doctype html><script type="module" src="/page.js"></script>'
        return new Response(html, { headers: { 'content-type': 'text/html' } })
      }
      if (pathname === '/page.js') {
        return new Response(script, { headers: { 'content-type': 'text/javascript' } })
      }
      if (pathname === '/manifests.json') return Response.json(manifests)
      const fixture = Bun.file(at(`../fixtures/${basename(pathname)}`))
      return (await fixture.exists()) ? new Response(fixture) : new Response('', { status: 404 })
    },
  })
  const asked: string[] = []
  const files = Bun.serve({
    port: 0,
    async fetch(request) {
      const name = basename(new URL(request.url).pathname)
      asked.push(name)
      const file = Bun.file(FILES[name] ?? '')
      return new Response(name.endsWith('.txt') ? TELL_PLANES + (await file.text()) : file, {
        headers: {
          'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'text/plain',
          'access-control-allow-origin': '*',
          // Stale at once, as some hours later from a server that sends no `Cache-Control`.
          'cache-control': 'max-age=0',
          etag: '"1"',
        },
      })
    },
  })
  const filesUrl = `http://localhost:${files.port}`
  const profile = await mkdtemp(join(tmpdir(), 'react-native-scanner-browser-'))
  let passed = true
  try {
    for (const server of webgpu ? ['running'] : ['running', 'stopped']) {
      if (server === 'stopped') await files.stop(true)
      report = Promise.withResolvers()
      visits++
      const query = `visit=${visits}&files=${filesUrl}${setup.jspi ? '' : '&no-jspi'}`
      const url = `http://localhost:${pages.port}/?${query}`
      const result = await visit(browser, profile, url, report.promise)
      const wrong = problems(result, setup)
      const drawn = !('error' in result) && result.planesRead === null
      const outcome = wrong.join('; ') || (drawn ? 'ok (this browser shows no planes)' : 'ok')
      console.log(`  ${setup.name}, the files' server ${server}: ${outcome}`)
      if (wrong.length > 0) passed = false
    }
    const engines = asked.filter((name) => /^(ort|worker)/.test(name)).sort()
    // One build, once: a second visit asks a server that is stopped.
    const expected = [setup.build, setup.worker].join(', ')
    if (engines.join(', ') === expected) return passed
    console.log(`  ONNX Runtime: expected ${expected}, downloaded ${engines.join(', ') || 'none'}`)
    return false
  } finally {
    await Promise.all([pages.stop(true), files.stop(true)])
    await rm(profile, { recursive: true, force: true })
  }
}

const browsers = process.argv.slice(2).filter((arg) => arg !== '--webgpu')
if (browsers.length === 0) {
  console.error('usage: bun run web:check [--webgpu] <browser binary>...')
  process.exit(2)
}
let failed = false
for (const browser of browsers) {
  const version = await Bun.$`${browser} --version`.nothrow().quiet().text()
  console.log(version.trim() || browser)
  for (const setup of SETUPS) if (!(await check(browser, setup))) failed = true
}
process.exit(failed ? 1 : 0)
