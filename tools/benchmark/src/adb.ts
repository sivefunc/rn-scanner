// What the scripts that drive a phone over adb (device.ts, captures.ts) share.

/** An `adb` command that exited with an error: the phone was not reached, or the command failed. */
export class AdbError extends Error {}

/**
 * A runner of `adb -s <serial> <args>`. It resolves to the command's stdout and rejects with an
 * `AdbError` on a non-zero exit.
 */
export function adbFor(serial: string): (...cmd: string[]) => Promise<string> {
  return async (...cmd) => {
    const proc = Bun.spawn(['adb', '-s', serial, ...cmd], { stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) throw new AdbError(`adb ${cmd.join(' ')} exited with ${code}: ${err.trim()}`)
    return out
  }
}

/** Nearest-rank percentile `p` (0..100), as in apps/example/src/perf.ts; null without values. */
export function nearestRank(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1] as number
}
