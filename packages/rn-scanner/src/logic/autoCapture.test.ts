import { describe, expect, test } from 'bun:test'
import { createAutoCapture } from './autoCapture'

// Default sensitivity 0.7 -> hold 1020 ms; cooldown 1500 ms. Frames every 30 ms.
const HOLD = 1020

describe('createAutoCapture', () => {
  test('ready held for holdMs fires exactly once', () => {
    const a = createAutoCapture()
    let fires = 0
    let sawCountdown = false
    for (let t = 0; t <= 3000; t += 30) {
      const r = a.update('ready', t)
      if (r.fire) {
        fires++
        expect(t).toBeGreaterThanOrEqual(HOLD)
        expect(t).toBeLessThan(HOLD + 30)
        expect(r.state).toBe('capturing')
      }
      if (r.state === 'countdown') {
        sawCountdown = true
        expect(r.progress).toBeGreaterThanOrEqual(0)
        expect(r.progress).toBeLessThan(1)
      }
    }
    expect(sawCountdown).toBe(true)
    expect(fires).toBe(1)
  })

  test('a problem shorter than graceMs pauses the countdown', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 600; t += 30) expect(a.update('ready', t).fire).toBe(false)
    // Last ready at 570: the progress stays there while the problem lasts.
    const paused = a.update('moving', 600)
    expect(paused).toEqual({ state: 'countdown', progress: 570 / HOLD, fire: false })
    expect(a.update('no-document', 1000).state).toBe('countdown')
    // Ready again within 500 ms of the last ready: the countdown kept its start, so it fires now.
    let firedAt = -1
    for (let t = 1060; firedAt < 0 && t < 3000; t += 30) if (a.update('ready', t).fire) firedAt = t
    expect(firedAt).toBe(1060)
  })

  test('a problem longer than graceMs cancels the countdown', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 600; t += 30) a.update('ready', t)
    expect(a.update('moving', 600).state).toBe('countdown')
    expect(a.update('moving', 1080)).toEqual({ state: 'locking', progress: 0, fire: false })
    // The countdown restarts: ready for less than holdMs after the interruption does not fire.
    for (let t = 1110; t < 1110 + HOLD; t += 30) expect(a.update('ready', t).fire).toBe(false)
    expect(a.update('ready', 1110 + HOLD).fire).toBe(true)
  })

  test('a ready after a pause longer than graceMs starts a new countdown', () => {
    const a = createAutoCapture()
    expect(a.update('ready', 0).fire).toBe(false)
    expect(a.update('ready', 60_000)).toEqual({ state: 'countdown', progress: 0, fire: false })
  })

  test('no-document is searching, any other problem is locking', () => {
    const a = createAutoCapture()
    expect(a.update('no-document', 0).state).toBe('searching')
    expect(a.update('partial', 30).state).toBe('locking')
  })

  test('partial throughout never fires', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 10_000; t += 30) {
      const r = a.update('partial', t)
      expect(r.fire).toBe(false)
      expect(r.state).toBe('locking')
    }
  })

  test('after done, cooldown blocks for 1500 ms on the update clock, then a fresh countdown', () => {
    const a = createAutoCapture()
    // Epoch milliseconds: the cooldown only uses the times given to update.
    let t = 1.7e12
    while (!a.update('ready', t).fire) t += 30
    expect(a.update('ready', t + 30).state).toBe('capturing')
    a.done()
    const doneAt = t + 100
    for (let u = doneAt; u < doneAt + 1500; u += 30) {
      const r = a.update('ready', u)
      expect(r.state).toBe('cooldown')
      expect(r.fire).toBe(false)
    }
    const after = a.update('ready', doneAt + 1500)
    expect(after.state).toBe('countdown')
    expect(after.fire).toBe(false)
    let fired = false
    for (let u = doneAt + 1530; u <= doneAt + 1500 + HOLD; u += 30)
      fired ||= a.update('ready', u).fire
    expect(fired).toBe(true)
  })

  test('sensitivity sets the hold time', () => {
    const a = createAutoCapture({ sensitivity: 1 })
    for (let t = 0; t < 600; t += 50) expect(a.update('ready', t).fire).toBe(false)
    expect(a.update('ready', 600).fire).toBe(true)
  })

  test('reset returns to searching', () => {
    const a = createAutoCapture()
    a.update('ready', 0)
    a.reset()
    expect(a.update('ready', 5000).progress).toBe(0)
  })
})
