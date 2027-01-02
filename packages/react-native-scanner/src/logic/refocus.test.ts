import { expect, test } from 'bun:test'
import type { Guidance } from './guidance'
import { createRefocus } from './refocus'

/** The times, every 100 ms up to `endMs`, at which the rule asks for focus. */
function asks(failingAt: (tMs: number) => Guidance[], endMs: number, onHold = false): number[] {
  const refocus = createRefocus()
  const times: number[] = []
  for (let t = 0; t <= endMs; t += 100) {
    if (!refocus.update(failingAt(t), t, onHold)) continue
    refocus.asked(t)
    times.push(t)
  }
  return times
}

test('a still page that stays blurred is focused after 1.5 s, then every 4 s', () => {
  expect(asks(() => ['blurred'], 10_000)).toEqual([1500, 5500, 9500])
})

test('a camera that focuses by itself in time is left alone', () => {
  expect(asks((t) => (t < 1400 ? ['blurred'] : []), 10_000)).toEqual([])
})

test('blur while the page moves does not count, and starts the wait again', () => {
  expect(asks(() => ['blurred', 'moving'], 10_000)).toEqual([])
  expect(asks(() => ['blurred', 'hold-still'], 10_000)).toEqual([])
  expect(asks((t) => (t === 1000 ? ['blurred', 'moving'] : ['blurred']), 3000)).toEqual([2600])
})

test('other problems do not hide the blur; no page, no request', () => {
  expect(asks(() => ['too-dark', 'blurred'], 2000)).toEqual([1500])
  expect(asks(() => ['no-document'], 10_000)).toEqual([])
})

test('two requests are 4 s apart, also when the page was sharp in between', () => {
  // Sharp at 2 s only: blurred again from 2.1 s, so 3.6 s would be due by the first rule.
  expect(asks((t) => (t === 2000 ? [] : ['blurred']), 6000)).toEqual([1500, 5500])
})

test('a request that could not be made does not start the 4 s', () => {
  const refocus = createRefocus()
  refocus.update(['blurred'], 0)
  expect(refocus.update(['blurred'], 1500)).toBe(true)
  // Not asked: the camera was not ready.
  expect(refocus.update(['blurred'], 1600)).toBe(true)
  refocus.asked(1600)
  expect(refocus.update(['blurred'], 5500)).toBe(false)
  expect(refocus.update(['blurred'], 5600)).toBe(true)
})

test('with `onHold` each page is focused once, as soon as it is held, sharp or not', () => {
  const view = (t: number): Guidance[] => {
    if (t < 500 || (t >= 6000 && t < 7000)) return ['no-document']
    if (t < 1000) return ['partial']
    if (t < 1200) return ['moving']
    return []
  }
  expect(asks(view, 10_000, true)).toEqual([1200, 7000])
  expect(asks(() => ['blurred'], 1000, true)).toEqual([0])
  expect(asks(() => ['too-dark'], 10_000, true)).toEqual([])
})

test('with `onHold` a page that stays blurred is still asked for again, never within 4 s', () => {
  expect(asks(() => ['blurred'], 9000, true)).toEqual([0, 4000, 8000])
  // A page that comes and goes does not keep the lens moving.
  const flicker = (t: number): Guidance[] => (t % 1000 < 500 ? [] : ['no-document'])
  expect(asks(flicker, 9000, true)).toEqual([0, 4000, 8000])
})

test('`onHold` turned on later keeps what was asked before', () => {
  const refocus = createRefocus()
  expect(refocus.update(['blurred'], 0)).toBe(false)
  expect(refocus.update(['blurred'], 1500)).toBe(true)
  refocus.asked(1500)
  expect(refocus.update([], 6000, true)).toBe(false)
  refocus.update(['no-document'], 6100, true)
  expect(refocus.update([], 6200, true)).toBe(true)
})
