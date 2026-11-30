import { describe, expect, test } from 'bun:test'
import { createReplayLoop } from './replayLoop'

/** A detector whose results the test settles by hand. */
function manual() {
  const pending: ((r: string) => void)[] = []
  const rejects: ((e: unknown) => void)[] = []
  const started: string[] = []
  return {
    started,
    detect: (image: string) =>
      new Promise<string>((resolve, reject) => {
        started.push(image)
        pending.push(resolve)
        rejects.push(reject)
      }),
    settle: async (result = 'r') => {
      pending.shift()?.(result)
      rejects.shift()
      await Promise.resolve()
    },
    failNext: async (error: unknown) => {
      rejects.shift()?.(error)
      pending.shift()
      await Promise.resolve()
    },
  }
}

describe('createReplayLoop', () => {
  test('a tick while a detection runs is skipped, not queued', async () => {
    const m = manual()
    const delivered: string[] = []
    const l = createReplayLoop({
      images: ['a', 'b', 'c'],
      loop: true,
      detect: m.detect,
      deliver: (r, i) => delivered.push(`${i}:${r}`),
    })
    l.tick()
    l.tick()
    l.tick()
    expect(m.started).toEqual(['a'])
    await m.settle('x')
    expect(delivered).toEqual(['a:x'])
    l.tick()
    expect(m.started).toEqual(['a', 'b'])
  })

  test('loops back to the first image, or stops after the last', async () => {
    for (const loop of [true, false]) {
      const m = manual()
      const l = createReplayLoop({
        images: ['a', 'b'],
        loop,
        detect: m.detect,
        deliver: () => {},
      })
      for (let i = 0; i < 4; i++) {
        l.tick()
        await m.settle()
      }
      expect(m.started).toEqual(loop ? ['a', 'b', 'a', 'b'] : ['a', 'b'])
    }
  })

  test('a failed detection is reported, frees the loop and moves on', async () => {
    const m = manual()
    const errors: unknown[] = []
    const l = createReplayLoop({
      images: ['a', 'b'],
      loop: true,
      detect: m.detect,
      deliver: () => {},
      fail: (e) => errors.push(e),
    })
    l.tick()
    await m.failNext('boom')
    l.tick()
    expect(errors).toEqual(['boom'])
    expect(m.started).toEqual(['a', 'b'])
  })

  test('after stop, nothing is delivered or started', async () => {
    const m = manual()
    const delivered: string[] = []
    const l = createReplayLoop({
      images: ['a'],
      loop: true,
      detect: m.detect,
      deliver: (r) => delivered.push(r),
    })
    l.tick()
    l.stop()
    await m.settle()
    l.tick()
    expect(delivered).toEqual([])
    expect(m.started).toEqual(['a'])
  })

  test('no images: ticks do nothing', () => {
    const m = manual()
    const l = createReplayLoop({ images: [], loop: true, detect: m.detect, deliver: () => {} })
    l.tick()
    expect(m.started).toEqual([])
  })
})
