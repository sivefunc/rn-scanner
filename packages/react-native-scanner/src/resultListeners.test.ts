import { describe, expect, test } from 'bun:test'
import { publishResult, subscribeToResults } from './resultListeners'

type FrameResult = { found: boolean }

function fakeDetector() {
  let calls = 0
  let onResult: (r: FrameResult) => void = () => {}
  const detector = {
    setOnResult(f: (r: FrameResult) => void) {
      calls++
      onResult = f
    },
  }
  return { detector, emit: (r: FrameResult) => onResult(r), setOnResultCalls: () => calls }
}

const RESULT: FrameResult = { found: false }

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

describe('publishResult', () => {
  test('reaches the subscribers like a camera result, and is harmless without any', () => {
    const { detector } = fakeDetector()
    publishResult(detector, RESULT)
    const a: FrameResult[] = []
    subscribeToResults(detector, (r) => a.push(r))
    publishResult(detector, RESULT)
    expect(a).toEqual([RESULT])
  })
})
