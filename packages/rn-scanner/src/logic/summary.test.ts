import { expect, test } from 'bun:test'
import { createScanLog } from './summary'

const ok = (found: boolean, totalMs = 100) => ({ found, timings: { totalMs } })

test('tells how a scan went, step by step', () => {
  const log = createScanLog(1000)
  log.update(ok(false, 300), { guidance: 'no-document', capture: 'searching' }, 1500)
  log.update(ok(true), { guidance: 'too-far', capture: 'locking' }, 2000)
  log.update(ok(true), { guidance: 'ready', capture: 'countdown' }, 3000)
  // The page moved: the countdown is lost, and starts again.
  log.update(ok(true), { guidance: 'moving', capture: 'locking' }, 3400)
  log.update(ok(true), { guidance: 'ready', capture: 'countdown' }, 4000)
  log.update(ok(true), { guidance: 'ready', capture: 'capturing' }, 5000)
  log.captured(true)
  log.update({ found: false, error: 'lost' }, { guidance: 'ready', capture: 'paused' }, 5200)
  expect(log.summary(6000)).toEqual({
    durationMs: 5000,
    results: 7,
    found: 5,
    failures: 1,
    firstResultMs: 500,
    firstFoundMs: 1000,
    firstReadyMs: 2000,
    guidanceMs: { 'no-document': 500, 'too-far': 1000, ready: 2400, moving: 600 },
    countdowns: 2,
    countdownsLost: 1,
    captures: 1,
    capturesFailed: 0,
    detectionMs: { p50: 100, p95: 300 },
  })
})

test('a scan closed before anything came says so', () => {
  const summary = createScanLog(0).summary(800)
  expect(summary).toMatchObject({ durationMs: 800, results: 0, firstResultMs: null })
  expect(summary.detectionMs).toBeNull()
})

test('one closed during a countdown lost it', () => {
  const log = createScanLog(0)
  log.update(ok(true), { guidance: 'ready', capture: 'countdown' }, 100)
  expect(log.summary(200)).toMatchObject({ countdowns: 1, countdownsLost: 1, captures: 0 })
})
