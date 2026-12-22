// How long automatic captures take on an Android device, over adb: from "Scan again" (the camera
// starts) to the page. For a page that lies still in view of a phone on a stand, which is where a
// camera whose autofocus settled wrong stays blurred.
//
//   bun tools/benchmark/src/captures.ts --serial <adb serial> --package <app id> --label <name>
//     [--count 20]
//
// Open the example's Scanner tab first, with the page in view, and wait for a captured page. The
// script presses "Scan again" and reads the `RNSCANNER_CAPTURE` line the app logs for each page
// (apps/example/src/ScannerScreen.tsx). Writes
// `tools/benchmark/results/device/<model>-captures-<label>.json`.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const TAG = 'RNSCANNER_CAPTURE '
/** A capture that takes longer than this counts as not taken, milliseconds. */
const LIMIT_MS = 90_000

const { values: args } = parseArgs({
  options: {
    serial: { type: 'string' },
    package: { type: 'string' },
    label: { type: 'string' },
    count: { type: 'string', default: '20' },
  },
})
const count = Number(args.count)
if (!args.serial || !args.package || !args.label || !(count > 0)) {
  console.error('--serial, --package and --label are required; --count is a positive number')
  process.exit(2)
}
const { serial, package: appId, label } = args

/** Runs `adb -s <serial> <args>` and returns its stdout; throws on a non-zero exit. */
async function adb(...cmd: string[]): Promise<string> {
  const proc = Bun.spawn(['adb', '-s', serial, ...cmd], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) throw new Error(`adb ${cmd.join(' ')} exited with ${code}: ${err.trim()}`)
  return out
}

/** The center of the "Scan again" button, from the screen's layout; null when it is not shown. */
async function scanAgain(): Promise<[string, string] | null> {
  const file = '/sdcard/rnscanner-ui.xml'
  // The dump fails while the camera's screen moves; the old file must not answer for it.
  const xml = await adb('shell', `rm -f ${file}; uiautomator dump ${file} >&2; cat ${file}; true`)
  await adb('shell', 'rm', '-f', file)
  const m = /text="Scan again"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(xml)
  if (!m) return null
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = m.slice(1).map(Number)
  return [String(Math.round((x0 + x1) / 2)), String(Math.round((y0 + y1) / 2))]
}

/** A page the app logged: how long it waited for it, and what found it. */
interface Capture {
  readonly waitMs: number
  readonly captureMs: number | null
  readonly quadSource: string
}

/** The app's PID; empty when it is not running (`pidof` exits 1 then, adb's own failures throw). */
const pidOf = async () => (await adb('shell', `pidof ${appId}; true`)).trim()

/** The app's first capture logged after `since` (the phone's clock); null after `LIMIT_MS`. */
async function nextCapture(since: string): Promise<Capture | null> {
  const until = Date.now() + LIMIT_MS
  while (Date.now() < until) {
    const log = await adb('logcat', '-d', '-T', since, '--pid', pid, '-s', 'ReactNativeJS:V')
    const line = log.split('\n').find((l) => l.includes(TAG))
    if (line) {
      const capture = JSON.parse(line.slice(line.indexOf(TAG) + TAG.length)) as Capture
      return capture.waitMs <= LIMIT_MS ? capture : null
    }
    await Bun.sleep(500)
  }
  return null
}

const model = (await adb('shell', 'getprop', 'ro.product.model')).trim()
const android = (await adb('shell', 'getprop', 'ro.build.version.release')).trim()
const pid = await pidOf()
if (!pid) {
  console.error(`${appId} is not running`)
  process.exit(1)
}
const captures: (Capture | null)[] = []
for (let i = 0; i < count; i++) {
  const button = await scanAgain()
  if (!button) {
    console.error('No captured page on the screen: open the Scanner tab with the page in view')
    if (i === 0) process.exit(1)
    // The app stopped or was left: what was measured until then is still written.
    break
  }
  const since = (await adb('shell', 'date', '+%s.%3N')).trim()
  await adb('shell', 'input', 'tap', ...button)
  const capture = await nextCapture(since)
  captures.push(capture)
  console.log(`${i + 1}: ${capture ? `${(capture.waitMs / 1000).toFixed(1)} s` : 'no page'}`)
  if (!capture) break
  await Bun.sleep(1000)
}

const waits = captures.flatMap((c) => (c ? [c.waitMs] : [])).sort((a, b) => a - b)
/** Nearest-rank percentile, as in device.ts. */
const rank = (p: number) => waits[Math.max(1, Math.ceil((p / 100) * waits.length)) - 1] ?? null
const report = {
  device: { model, android },
  package: appId,
  label,
  captures: captures.length,
  notTaken: captures.filter((c) => c === null).length,
  waitMs: { p50: rank(50), p90: rank(90), max: waits.at(-1) ?? null },
  over10s: waits.filter((w) => w > 10_000).length,
  sameProcess: (await pidOf()) === pid,
  each: captures,
  date: new Date().toISOString().slice(0, 10),
}
const dir = join(import.meta.dir, '..', 'results', 'device')
mkdirSync(dir, { recursive: true })
const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-')
const path = join(dir, `${safe(model)}-captures-${safe(label)}.json`)
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
console.log(`Wrote ${path}`)
