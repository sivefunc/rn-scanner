// Device performance report, read from an Android device over adb. The example app's live screen
// runs for 120 s on "Run 120 s" and logs one `RNSCANNER_BENCH` line (apps/example/src/perf.ts);
// this script clears logcat, waits for that line, samples the app's memory every 5 s meanwhile and
// writes `tools/benchmark/results/device/<model>-<provider>.json`.
//
//   bun tools/benchmark/src/device.ts --serial <adb serial> --package <app id> [--soak <minutes>]
//     [--label <text>]
//
// `--label` goes at the end of the file name, so a run under other conditions keeps the last one.
// Start the app on the live screen first, then this script, then press "Run 120 s". With
// `--soak N` the script also watches for N minutes (counted from its start, so N >= 3 leaves room
// for the run) and fails on a crash of the app in logcat (FATAL, SIGABRT) or a change of its PID.
// A lost adb connection (wireless debugging drops now and then) is waited out, and says nothing
// about the app; after `ADB_LOST_LIMIT_MS` the script gives up without writing a report.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const USAGE =
  'Usage: bun tools/benchmark/src/device.ts --serial <adb serial> --package <app id> [--soak <minutes>] [--label <text>]'

/** The marker the app logs before the JSON (BENCH_TAG of apps/example/src/perf.ts). */
const BENCH_TAG = 'RNSCANNER_BENCH '
/** Memory sampling period, milliseconds. */
const MEMORY_EVERY_MS = 5000
/** Length of the app's run, seconds (RUN_MS of apps/example/src/LiveDebugScreen.tsx). */
const RUN_S = 120
/** Without `--soak`: how long to wait for the line before giving up, milliseconds. */
const WAIT_LIMIT_MS = 10 * 60_000
/** How long adb may be unreachable before the script gives up, milliseconds. */
const ADB_LOST_LIMIT_MS = 2 * 60_000
/** Pause before logcat is started again after it ended, milliseconds. */
const LOGCAT_RETRY_MS = 2000

const { values: args } = parseArgs({
  options: {
    serial: { type: 'string' },
    package: { type: 'string' },
    soak: { type: 'string' },
    label: { type: 'string' },
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

if (!args.serial || !args.package) {
  console.error(`--serial and --package are required\n${USAGE}`)
  process.exit(2)
}
const serial = args.serial
const appId = args.package
const soakMin = args.soak === undefined ? null : Number(args.soak)
if (soakMin !== null && !(soakMin > 0))
  fail(`--soak must be a positive number of minutes\n${USAGE}`)

/** An adb command that exited with an error: `silent` when it printed nothing at all. */
class AdbError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly silent: boolean,
  ) {
    super(message)
  }
}

/** Runs `adb -s <serial> <args>` and returns its stdout; throws an `AdbError` on a non-zero exit. */
async function adb(...cmd: string[]): Promise<string> {
  const proc = Bun.spawn(['adb', '-s', serial, ...cmd], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) {
    throw new AdbError(
      `adb ${cmd.join(' ')} exited with ${code}: ${err.trim()}`,
      code,
      out.trim() === '' && err.trim() === '',
    )
  }
  return out
}

/**
 * The app's PID, or null when it is not running: `pidof` then exits 1 and prints nothing. adb's own
 * failures (no device, device offline) print a message and are thrown.
 */
async function pidOf(): Promise<string | null> {
  try {
    return (await adb('shell', 'pidof', appId)).trim() || null
  } catch (e) {
    if (e instanceof AdbError && e.code === 1 && e.silent) return null
    throw e
  }
}

/**
 * TOTAL PSS of the app in KiB from `dumpsys meminfo <app>`, or null when it is not there. Android 10
 * and later print `TOTAL PSS: <n>` in the summary; older versions only the `TOTAL <n> ...` row of
 * the table, whose first number is the PSS.
 */
function totalPssKb(meminfo: string): number | null {
  const m = /TOTAL PSS:\s+(\d+)/.exec(meminfo) ?? /^\s*TOTAL\s+(\d+)/m.exec(meminfo)
  return m ? Number(m[1]) : null
}

/**
 * CPU time process `pid` has used so far, all threads, in seconds: `utime` and `stime` of
 * `/proc/<pid>/stat`, in ticks of 1/100 s (USER_HZ, fixed on Android). They are the 14th and 15th
 * fields, counted after the process name, which is in parentheses and may contain spaces. Null when
 * the process is gone.
 */
async function cpuSeconds(pid: string): Promise<number | null> {
  try {
    const stat = await adb('shell', 'cat', `/proc/${pid}/stat`)
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const ticks = Number(fields[11]) + Number(fields[12])
    return Number.isFinite(ticks) ? ticks / 100 : null
  } catch {
    return null
  }
}

/**
 * CPU time each thread of process `pid` has used so far, in seconds. The key is the thread's id with
 * its start time (the 22nd field of its `stat`), because Linux gives the id of a thread that ended to
 * a new one.
 */
async function threadSeconds(pid: string): Promise<Map<string, { name: string; usedS: number }>> {
  const all = await adb('shell', `cat /proc/${pid}/task/*/stat 2>/dev/null; true`)
  const threads = new Map<string, { name: string; usedS: number }>()
  for (const line of all.split('\n')) {
    const open = line.indexOf('(')
    const close = line.lastIndexOf(')')
    if (open < 0 || close < 0) continue
    const fields = line.slice(close + 2).split(' ')
    const usedS = (Number(fields[11]) + Number(fields[12])) / 100
    if (Number.isFinite(usedS)) {
      const key = `${line.slice(0, open).trim()} ${fields[19]}`
      threads.set(key, { name: line.slice(open + 1, close), usedS })
    }
  }
  return threads
}

/**
 * How far the clock that counts the phone's sleep (`elapsedRealtime`) is ahead of the one that does
 * not (`uptimeMillis`, JavaScript's `performance.now()`), milliseconds. Null when the phone does not
 * say.
 */
async function sleptMs(): Promise<number | null> {
  // `true`: grep exits 1 when the line is not there, which is an answer; adb's own failures throw.
  const text = await adb('shell', 'dumpsys alarm | grep "Runtime uptime"; true')
  const read = (clock: string) => {
    const m = new RegExp(
      `\\(${clock}\\): \\+(?:(\\d+)d)?(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?(?:(\\d+)ms)?`,
    )
      .exec(text)
      ?.slice(1)
      .map((n) => Number(n ?? 0))
    if (!m) return null
    const [d = 0, h = 0, min = 0, s = 0, ms = 0] = m
    return (((d * 24 + h) * 60 + min) * 60 + s) * 1000 + ms
  }
  const [elapsed, uptime] = [read('elapsed'), read('uptime')]
  return elapsed === null || uptime === null ? null : elapsed - uptime
}

/** Nearest-rank percentile, as in apps/example/src/perf.ts. */
function nearestRank(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1] as number
}

const model = (await adb('shell', 'getprop', 'ro.product.model')).trim()
const android = (await adb('shell', 'getprop', 'ro.build.version.release')).trim()
const firstPid = await pidOf()
if (!firstPid) fail(`${appId} is not running on ${serial}: open it on the live screen first`)

await adb('logcat', '-c')
console.log(`${model} (Android ${android}), ${appId} PID ${firstPid}. Press "Run 120 s" now.`)

const startedAt = Date.now()
const memory: { tS: number; pssKb: number }[] = []
/** The first process's CPU time at every sample, both in seconds. */
const cpu: { atS: number; usedS: number }[] = []
/** The same for each of its threads. */
const threads: { atS: number; used: Awaited<ReturnType<typeof threadSeconds>> }[] = []
const pids = new Set([firstPid])
/** The app's PID at the last sample; null once it is gone. */
let lastPid: string | null = firstPid
/** Set by the logcat reader; an object so TypeScript does not narrow them to their first value. */
const seen: { bench: Record<string, unknown> | null; benchAtS: number; crash: string | null } = {
  bench: null,
  /** When the line came, seconds: the end of the app's run. NaN when a restarted logcat gave it. */
  benchAtS: 0,
  crash: null,
}

/**
 * The app's id as a whole name: not part of a longer one such as `<appId>.test` (an app id is
 * letters, digits, `_` and `.`).
 */
const appIdName = new RegExp(`(?<![\\w.])${appId.replaceAll('.', '\\.')}(?![\\w.])`)

/** Whether a crash report names the app: its id, or `pid N` / `PID: N` of one of its PIDs. */
function namesApp(text: string): boolean {
  if (appIdName.test(text)) return true
  return [...pids].some((p) => new RegExp(`\\b(pid|PID:) ${p}\\b`).test(text))
}

// logcat from the clear on. `FATAL EXCEPTION` is a Java crash, `Fatal signal` a native one
// (SIGABRT, SIGSEGV, ...). A crash of another process is ignored: the line itself or one of the
// next three must name the app (a Java crash names the process on the line after, a native one
// prints the PID and a truncated process name).
// It ends when adb loses the device and is then started again: that prints the log from the clear
// on once more, so nothing is missed, and what was already seen is not taken twice.
const startLogcat = () =>
  Bun.spawn(['adb', '-s', serial, 'logcat', '-v', 'brief'], { stdout: 'pipe', stderr: 'ignore' })
let logcat = startLogcat()
let watching = true
async function readLog(restarted: boolean): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ''
  let crashContext: string[] = []
  for await (const chunk of logcat.stdout) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const at = line.indexOf(BENCH_TAG)
      if (at >= 0 && !seen.bench) {
        try {
          seen.bench = JSON.parse(line.slice(at + BENCH_TAG.length).trim())
          seen.benchAtS = restarted ? Number.NaN : Date.now() / 1000
        } catch {
          console.error(`Unreadable ${BENCH_TAG.trim()} line: ${line}`)
        }
      }
      if (/FATAL|Fatal signal|SIGABRT/.test(line)) crashContext = [line]
      else if (crashContext.length > 0) crashContext.push(line)
      if (crashContext.length > 0) {
        const text = crashContext.join('\n')
        if (namesApp(text)) seen.crash ??= text
        if (crashContext.length >= 4) crashContext = []
      }
    }
  }
}
const readLogcat = (async () => {
  await readLog(false)
  while (watching) {
    await Bun.sleep(LOGCAT_RETRY_MS)
    if (!watching) return
    logcat = startLogcat()
    await readLog(true)
  }
})()

const deadline = startedAt + (soakMin !== null ? soakMin * 60_000 : WAIT_LIMIT_MS)
/** Since when adb has not answered, or null while it does. */
let lostAt: number | null = null
/** One sample of the app: its PID, memory and CPU time. Throws when adb cannot reach the device. */
async function sample(): Promise<void> {
  const pid = await pidOf()
  lastPid = pid
  if (!pid) return
  pids.add(pid)
  const pss = totalPssKb(await adb('shell', 'dumpsys', 'meminfo', appId))
  if (pss !== null) memory.push({ tS: Math.round((Date.now() - startedAt) / 1000), pssKb: pss })
  const usedS = pid === firstPid ? await cpuSeconds(pid) : null
  if (usedS !== null) cpu.push({ atS: Date.now() / 1000, usedS })
  const used = pid === firstPid ? await threadSeconds(pid) : null
  // Empty when the threads could not be read: every process has at least one.
  if (used?.size) threads.push({ atS: Date.now() / 1000, used })
}
// The last sample has to answer too: a soak that ends while adb is lost would not know its result.
while (Date.now() < deadline || lostAt !== null) {
  try {
    await sample()
    if (lostAt !== null) console.log('adb is back.')
    lostAt = null
  } catch (e) {
    if (!(e instanceof AdbError)) throw e
    if (lostAt === null) console.error(`adb lost the device, trying again (${e.message})`)
    lostAt ??= Date.now()
    if (Date.now() - lostAt > ADB_LOST_LIMIT_MS) {
      logcat.kill()
      fail(
        `adb has not reached ${serial} for ${ADB_LOST_LIMIT_MS / 60_000} minutes: no report written`,
      )
    }
  }
  if (soakMin !== null && (seen.crash || lastPid !== firstPid)) break
  if (soakMin === null && seen.bench) break
  await Bun.sleep(MEMORY_EVERY_MS)
}
watching = false
logcat.kill()
await readLogcat.catch(() => {})

const { bench, crash } = seen
const pidChanged = pids.size > 1 || lastPid !== firstPid
if (!bench) {
  fail(
    soakMin !== null
      ? `no ${BENCH_TAG.trim()} line during the soak (press "Run 120 s" in its first minutes)`
      : `no ${BENCH_TAG.trim()} line within ${WAIT_LIMIT_MS / 60_000} minutes`,
  )
}
// A soak reports a restart as its failure. A plain run has nothing to report then: its timings, CPU
// time and memory would be of different processes.
if (soakMin === null && pidChanged) fail('the app restarted or closed during the run: run it again')
const { provider, cameraMs, ...summary } = bench as {
  provider: string
  cameraMs?: { p50: number; p95: number }
}
// Frames stamped with the clock that counts sleep come out younger than they are by the sleep.
const slept = cameraMs && cameraMs.p50 < 0 ? await sleptMs() : 0
const age = (ms: number) => Math.round((ms + (slept ?? 0)) * 10) / 10
const pss = memory.map((m) => m.pssKb)
// Only the samples taken during the app's run, like its timings: before it, another model may have
// been selected, and a soak goes on long after it.
const inRun = (c: { atS: number }) => c.atS >= seen.benchAtS - RUN_S && c.atS <= seen.benchAtS
const duringRun = cpu.filter(inRun)
const [cpuFirst, cpuLast] = [duringRun[0], duringRun.at(-1)]
/** Threads that used less than this, in % of one core, are added up as `other`. */
const THREAD_MIN_PERCENT = 0.5
/**
 * CPU time by thread name over the run, in % of one core; a name can stand for several threads.
 * Added up from sample to sample, so a thread that ended during the run counts until its last one.
 */
function threadPercents(): Record<string, number> | null {
  const during = threads.filter(inRun)
  const [first, last] = [during[0], during.at(-1)]
  if (pidChanged || !first || !last || !(last.atS > first.atS)) return null
  const byName = new Map<string, number>()
  const lastS = new Map([...first.used].map(([key, { usedS }]) => [key, usedS]))
  for (const { used } of during.slice(1)) {
    for (const [key, { name, usedS }] of used) {
      const percent = (100 * (usedS - (lastS.get(key) ?? 0))) / (last.atS - first.atS)
      byName.set(name, (byName.get(name) ?? 0) + percent)
      lastS.set(key, usedS)
    }
  }
  const sorted = [...byName].sort((a, b) => b[1] - a[1])
  const shown = sorted.filter(([, v]) => v >= THREAD_MIN_PERCENT)
  const other = sorted.slice(shown.length).reduce((sum, [, v]) => sum + v, 0)
  return Object.fromEntries(
    [...shown, ['other', other] as const].map(([k, v]) => [k, Number(v.toFixed(1))]),
  )
}
const report = {
  device: { model, android },
  package: appId,
  provider,
  // How old a frame is when the detector gets it, to about 1 ms.
  cameraMs: cameraMs && slept !== null ? { p50: age(cameraMs.p50), p95: age(cameraMs.p95) } : null,
  ...summary,
  // The whole app's CPU time over the run, in % of one core (8 cores: up to 800). Null with fewer
  // than two samples in it, or when the app restarted during a soak (`soak.pidChanged`).
  cpuPercent:
    !pidChanged && cpuFirst && cpuLast && cpuLast.atS > cpuFirst.atS
      ? Math.round((100 * (cpuLast.usedS - cpuFirst.usedS)) / (cpuLast.atS - cpuFirst.atS))
      : null,
  // The same by thread, by name.
  cpuPercentByThread: threadPercents(),
  memory: {
    source: 'adb shell dumpsys meminfo, TOTAL PSS',
    everyS: MEMORY_EVERY_MS / 1000,
    samples: pss.length,
    pssKb: { p50: nearestRank(pss, 50), max: pss.length ? Math.max(...pss) : null },
    // Every sample, so growth over a soak shows.
    series: memory,
  },
  soak:
    soakMin === null
      ? null
      : { minutes: soakMin, passed: !crash && !pidChanged, crash, pidChanged },
  date: new Date().toISOString().slice(0, 10),
}

const dir = join(import.meta.dir, '..', 'results', 'device')
mkdirSync(dir, { recursive: true })
const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-')
const label = args.label ? `-${safe(args.label)}` : ''
const path = join(dir, `${safe(model)}-${safe(provider)}${label}.json`)
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
console.log(`Wrote ${path}`)
if (report.soak && !report.soak.passed) {
  fail(`Soak failed: ${crash ? `crash in logcat:\n${crash}` : 'the app PID changed'}`)
}
