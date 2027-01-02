// What an app hears when things go wrong, through the same functions the hooks use.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { connectScanner } from './connectScanner'
import { addDiagnosticsListener, type DiagnosticEvent, report } from './diagnostics'
import { observeLoad } from './loading'
import { publishResult, subscribeToResults } from './resultListeners'
import { createScanner } from './scanner'

let events: DiagnosticEvent[] = []
let stop = () => {}
beforeEach(() => {
  events = []
  stop = addDiagnosticsListener((event) => events.push(event))
})
afterEach(() => stop())

const TIMINGS = { totalMs: 5 }
const good = { found: false, timings: TIMINGS, frame: { width: 4, height: 3 } }

test('a load that fails has its code; one that is cancelled is no failure', async () => {
  const failing = observeLoad({ detector: 'm@1' }, async () => {
    throw new Error('[model-missing] there is no file')
  })
  await expect(failing).rejects.toMatchObject({ code: 'model-missing' })
  const cancelled = observeLoad({ detector: 'm@1' }, async () => {
    throw new Error('superseded by a later configure() or release()')
  })
  await expect(cancelled).rejects.toThrow('superseded')
  expect(events).toMatchObject([
    { type: 'load-started', detector: 'm@1' },
    { type: 'load-failed', code: 'model-missing', message: 'there is no file' },
    { type: 'load-started' },
  ])
})

test('an error of many frames in a row is told once, and its end too', () => {
  const detector = { setOnResult() {} }
  subscribeToResults(detector, () => {})
  // As the camera's results arrive: through the one function the detector has.
  let onResult = (_: unknown) => {}
  const camera = { setOnResult: (f: (r: unknown) => void) => void (onResult = f) }
  subscribeToResults(camera, () => {})
  const bad = { ...good, error: 'device lost' }
  for (const result of [good, bad, bad, bad, good, good]) onResult(result)
  expect(events).toMatchObject([
    { type: 'first-result', timings: TIMINGS },
    { type: 'detection-failed', code: 'detection-failed', message: 'device lost' },
    { type: 'detection-recovered', failures: 3 },
  ])
  // A replay's results are not the camera's.
  publishResult(detector, bad)
  expect(events).toHaveLength(3)
})

test('closing a scanner tells how the scan went', () => {
  const detector = { setOnResult() {}, setVisibleRegion() {} }
  const close = connectScanner(
    createScanner(),
    detector,
    () => ({}),
    () => {},
  )
  close()
  expect(events).toMatchObject([{ type: 'scan-ended', results: 0, captures: 0 }])
})

test('a listener that fails stops nobody', () => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  const remove = addDiagnosticsListener(() => {
    throw new Error('app bug')
  })
  const after: string[] = []
  const last = addDiagnosticsListener(({ type }) => after.push(type))
  report({ type: 'refocus' })
  remove()
  last()
  quiet.mockRestore()
  expect(after).toEqual(['refocus'])
})
