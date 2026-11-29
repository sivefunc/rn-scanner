import { describe, expect, test } from 'bun:test'
import { subscribeToResults } from './resultListeners'
import type { DocumentDetector, FrameResult } from './specs/DocumentDetector.nitro'

function fakeDetector() {
  let calls = 0
  let onResult: (r: FrameResult) => void = () => {}
  const detector = {
    setOnResult(f: (r: FrameResult) => void) {
      calls++
      onResult = f
    },
  } as unknown as DocumentDetector
  return { detector, emit: (r: FrameResult) => onResult(r), setOnResultCalls: () => calls }
}

const RESULT = { found: false } as FrameResult

describe('subscribeToResults', () => {
  test('two subscribers both receive results, through one setOnResult', () => {
    const { detector, emit, setOnResultCalls } = fakeDetector()
    const a: FrameResult[] = []
    const b: FrameResult[] = []
    subscribeToResults(detector, (r) => a.push(r))
    subscribeToResults(detector, (r) => b.push(r))
    emit(RESULT)
    expect(a).toEqual([RESULT])
    expect(b).toEqual([RESULT])
    expect(setOnResultCalls()).toBe(1)
  })

  test('an unsubscribed listener stops receiving', () => {
    const { detector, emit } = fakeDetector()
    const a: FrameResult[] = []
    const stop = subscribeToResults(detector, (r) => a.push(r))
    stop()
    emit(RESULT)
    expect(a).toEqual([])
  })
})
