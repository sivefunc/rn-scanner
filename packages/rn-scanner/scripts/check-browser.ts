// Checks the web detector in real browsers: `bun run web:check <browser binary>...`
//
// The tests run the detector's code in Bun, with other builds of ONNX Runtime and no worker. Here it is the
// built worker (`bun run web:build`) in the browser, so a feature that an old browser lacks shows, also
// one that a new version of ONNX Runtime starts to need. Each browser opens the page twice with the same
// profile, headless: with the files' server running, then with it stopped and the kept copies stale.
//
// Needs `bun run wasm:build`, `bun run web:build` and the default model's file.

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Point, Quad } from '../src/types'
import type { Report } from './browser-report'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const model = at('../../models/docaligner-fastvit-t8/')
const manifest = await Bun.file(join(model, 'manifest.json')).json()
/** The corners of the page on the photo, annotated by hand. */
const annotated: { width: number; height: number; quad: Quad } = (
  await Bun.file(at('../fixtures/annotations.json')).json()
)['notebook-on-desk.jpg']

const built = await Bun.build({
  entrypoints: [at('./browser-page.web.ts')],
  target: 'browser',
  format: 'esm',
})
const script = await built.outputs[0]?.text()

/** The files an app serves to the detector, by the names the page asks for. */
const FILES: Record<string, string> = {
  'core.wasm': at('../wasm/core.wasm'),
  'ort.wasm': Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm', at('.')),
  'ort-cpu.wasm': Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.wasm', at('.')),
  'model.onnx': join(model, manifest.file),
}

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
        // The machines of CI have no GPU, and Chromium's software one is not what phones have.
        '--disable-gpu',
        // Ubuntu lets only the browsers it knows create a sandbox; this one opens only this page.
        '--no-sandbox',
        // macOS would ask the user for the keychain.
        '--use-mock-keychain',
        '--password-store=basic',
      ]
  const running = Bun.spawn([browser, ...flags, url], { stdout: 'ignore', stderr: 'ignore' })
  const ended = running.exited.then((code): Report => ({ error: `it ended with code ${code}` }))
  const late = Bun.sleep(90_000).then((): Report => ({ error: 'no report in 90 s' }))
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
function problems(report: Report): string[] {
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
  return [
    off(report.still) < 0.03 ? '' : `still image: corners ${off(report.still)} off`,
    off(report.frame) < 0.03 ? '' : `camera frame: corners ${off(report.frame)} off`,
    report.empty === null ? '' : 'a page on the photo without one',
    page.bytes === page.width * page.height * 4 && page.width > 300
      ? ''
      : 'the page was not cut out',
  ].filter(Boolean)
}

async function check(browser: string): Promise<boolean> {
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
      if (pathname === '/manifest.json') return Response.json(manifest)
      const fixture = Bun.file(at(`../fixtures/${basename(pathname)}`))
      return (await fixture.exists()) ? new Response(fixture) : new Response('', { status: 404 })
    },
  })
  const asked: string[] = []
  const files = Bun.serve({
    port: 0,
    fetch(request) {
      const name = basename(new URL(request.url).pathname)
      asked.push(name)
      const type = name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
      return new Response(Bun.file(FILES[name] ?? ''), {
        headers: {
          'content-type': type,
          'access-control-allow-origin': '*',
          // Stale at once, as some hours later from a server that sends no `Cache-Control`.
          'cache-control': 'max-age=0',
          etag: '"1"',
        },
      })
    },
  })
  const filesUrl = `http://localhost:${files.port}`
  const profile = await mkdtemp(join(tmpdir(), 'rn-scanner-browser-'))
  let passed = true
  try {
    for (const server of ['running', 'stopped']) {
      if (server === 'stopped') await files.stop(true)
      report = Promise.withResolvers()
      visits++
      const url = `http://localhost:${pages.port}/?visit=${visits}&files=${filesUrl}`
      const result = await visit(browser, profile, url, report.promise)
      const wrong = problems(result)
      const engine = 'error' in result ? '' : ` (${result.backend})`
      console.log(
        `  the files' server ${server}${engine}: ${wrong.length > 0 ? wrong.join('; ') : 'ok'}`,
      )
      if (wrong.length > 0) passed = false
    }
    const engines = asked.filter((name) => name.startsWith('ort'))
    // One build, once: the second visit asks a server that is stopped.
    if (engines.length === 1) return passed
    console.log(
      `  ONNX Runtime downloads: one expected, not ${engines.length} (${engines.join(', ')})`,
    )
    return false
  } finally {
    await Promise.all([pages.stop(true), files.stop(true)])
    await rm(profile, { recursive: true, force: true })
  }
}

const browsers = process.argv.slice(2)
if (browsers.length === 0) {
  console.error('usage: bun run web:check <browser binary>...')
  process.exit(2)
}
let failed = false
for (const browser of browsers) {
  const version = await Bun.$`${browser} --version`.nothrow().quiet().text()
  console.log(version.trim() || browser)
  if (!(await check(browser))) failed = true
}
process.exit(failed ? 1 : 0)
