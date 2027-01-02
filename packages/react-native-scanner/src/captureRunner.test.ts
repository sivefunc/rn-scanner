import { describe, expect, test } from 'bun:test'
import { createCaptureRunner } from './captureRunner'

/** A runner whose captures settle when the test says so. */
function runner() {
  const takes: { resolve: (page: string) => void; reject: (e: Error) => void }[] = []
  const r = createCaptureRunner(
    () =>
      new Promise<string>((resolve, reject) => {
        takes.push({ resolve, reject })
      }),
  )
  const pages: string[] = []
  const errors: unknown[] = []
  const flush = () =>
    r.flush(
      (p) => pages.push(p),
      (e) => errors.push(e),
    )
  return { r, takes, pages, errors, flush }
}

/** How a promise settled, after the pending callbacks ran. */
async function outcome(p: Promise<unknown>) {
  let s = 'pending'
  p.then(
    () => {
      s = 'resolved'
    },
    () => {
      s = 'rejected'
    },
  )
  await new Promise((r) => setTimeout(r, 0))
  return s
}

describe('createCaptureRunner', () => {
  test('an automatic capture starts on flush, delivers its page and resolves', async () => {
    const f = runner()
    const auto = f.r.request()
    expect(f.takes).toHaveLength(0)
    f.flush()
    expect(f.takes).toHaveLength(1)
    f.takes[0]?.resolve('page 1')
    expect(await outcome(auto)).toBe('resolved')
    expect(f.pages).toEqual(['page 1'])
  })

  test('a failed automatic capture rejects (auto-capture re-arms) and reports the error', async () => {
    const f = runner()
    const auto = f.r.request()
    f.flush()
    f.takes[0]?.reject(new Error('no photo'))
    expect(await outcome(auto)).toBe('rejected')
    expect(f.errors).toHaveLength(1)
    expect(f.pages).toEqual([])
  })

  test('re-armed during a capture: the next fire is abandoned, the page arrives once', async () => {
    const f = runner()
    const first = f.r.request()
    f.flush()
    // The app re-arms while the first capture runs, and the countdown completes again.
    f.r.abandon()
    const second = f.r.request()
    f.flush()
    expect(f.takes).toHaveLength(1)
    expect(await outcome(second)).toBe('rejected')
    f.takes[0]?.resolve('page 1')
    expect(await outcome(first)).toBe('resolved')
    expect(f.pages).toEqual(['page 1'])
    // Nothing is running now: the next fire takes a new photo.
    const third = f.r.request()
    f.flush()
    expect(f.takes).toHaveLength(2)
    f.takes[1]?.resolve('page 2')
    expect(await outcome(third)).toBe('resolved')
    expect(f.pages).toEqual(['page 1', 'page 2'])
  })

  test('a manual capture in flight: the automatic one is abandoned, not handed its page', async () => {
    const f = runner()
    let taken = 0
    const manual = f.r.capture(() => taken++)
    const again = f.r.capture(() => taken++)
    expect(f.takes).toHaveLength(1)
    const auto = f.r.request()
    f.flush()
    expect(await outcome(auto)).toBe('rejected')
    f.takes[0]?.resolve('page 1')
    expect(await Promise.all([manual, again])).toEqual(['page 1', 'page 1'])
    expect(taken).toBe(2)
    expect(f.pages).toEqual([])
  })

  test('re-armed during a manual capture: its page arrives, but does not count as taken', async () => {
    const f = runner()
    let taken = 0
    const manual = f.r.capture(() => taken++)
    f.r.abandon()
    f.takes[0]?.resolve('page 1')
    expect(await manual).toBe('page 1')
    expect(taken).toBe(0)
  })

  test('abandon drops a queued capture before it starts', async () => {
    const f = runner()
    const auto = f.r.request()
    f.r.abandon()
    f.flush()
    expect(f.takes).toHaveLength(0)
    expect(await outcome(auto)).toBe('rejected')
  })
})
