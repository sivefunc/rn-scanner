import { describe, expect, test } from 'bun:test'
import { createAutoCapture } from './autoCapture'

// Default sensitivity 0.7 -> hold 1020 ms. Frames every 30 ms.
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

  test('a problem shorter than the grace period pauses the countdown without counting', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 600; t += 30) expect(a.update('ready', t).fire).toBe(false)
    // 570 ms counted. The problem keeps it there, neither counting nor losing it.
    expect(a.update('moving', 600)).toEqual({
      state: 'countdown',
      progress: 570 / HOLD,
      fire: false,
    })
    expect(a.update('no-document', 1000).state).toBe('countdown')
    // Ready again 490 ms after the last ready: counting resumes from the next ready, and the
    // countdown fires once 1020 ms of ready have been counted, at 1060 + 450.
    let firedAt = -1
    for (let t = 1060; firedAt < 0 && t < 3000; t += 30) if (a.update('ready', t).fire) firedAt = t
    expect(firedAt).toBe(1510)
  })

  test('one short dropout in a long ready stretch delays the capture by its length', () => {
    const a = createAutoCapture()
    let firedAt = -1
    for (let t = 0; firedAt < 0 && t < 3000; t += 30) {
      if (a.update(t === 600 ? 'glare' : 'ready', t).fire) firedAt = t
    }
    // Not counted: 570 -> 600 (to the dropout) and 600 -> 630 (back from it).
    expect(firedAt).toBe(HOLD + 60)
  })

  test('the time counts while only the lens is off, and the capture waits for it to settle', () => {
    const machine = createAutoCapture()
    machine.setSensitivity(1)
    const fires: number[] = []
    // Held from 0 on, blurred from 100 to 900: the hold of 600 ms is over before the page is sharp.
    for (let t = 0; t <= 2000; t += 100) {
      const blurred = t >= 100 && t <= 900
      if (machine.update(blurred ? 'blurred' : 'ready', t).fire) fires.push(t)
    }
    expect(fires).toEqual([1300])
  })

  test('blur counts too when something else is wrong with the page', () => {
    const machine = createAutoCapture()
    machine.setSensitivity(1)
    const fires: number[] = []
    for (let t = 0; t <= 2000; t += 100) {
      // Blurred until 1000, and too dark as well at the end of that.
      const r =
        t > 1000
          ? machine.update('ready', t)
          : t >= 800
            ? machine.update('too-dark', t, true, ['too-dark', 'blurred'])
            : machine.update('blurred', t)
      if (r.fire) fires.push(t)
    }
    expect(fires).toEqual([1400])
  })

  test('a page that never gets sharp is never captured', () => {
    const machine = createAutoCapture()
    for (let t = 0; t <= 10_000; t += 100) {
      expect(machine.update('blurred', t).fire).toBe(false)
    }
    expect(machine.state).toBe('countdown')
  })

  test('scattered ready updates among other problems never fire', () => {
    // 30 Hz, glare on every update but one every 450 ms: each gap is within the grace period, so the
    // countdown stays alive, but no time between two ready updates is ever counted.
    const a = createAutoCapture()
    for (let i = 0; i * (1000 / 30) < 20_000; i++) {
      const t = i * (1000 / 30)
      const primary = i % 14 === 0 ? 'ready' : 'glare'
      expect(a.update(primary, t).fire).toBe(false)
    }
  })

  test('a problem longer than the grace period cancels the countdown', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 600; t += 30) a.update('ready', t)
    expect(a.update('moving', 600).state).toBe('countdown')
    expect(a.update('moving', 1080)).toEqual({ state: 'locking', progress: 0, fire: false })
    // The countdown restarts: ready for less than holdMs after the interruption does not fire.
    for (let t = 1110; t < 1110 + HOLD; t += 30) expect(a.update('ready', t).fire).toBe(false)
    expect(a.update('ready', 1110 + HOLD).fire).toBe(true)
  })

  test('a ready after a pause longer than the grace period starts a new countdown', () => {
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

  /** A machine that has just fired, and the time of the fire. */
  function fired(t0 = 1.7e12) {
    const a = createAutoCapture()
    let t = t0
    while (!a.update('ready', t).fire) t += 30
    return { a, t }
  }

  test('after done, paused until reset: a page left in view is not taken again', () => {
    const { a, t } = fired()
    expect(a.update('ready', t + 30).state).toBe('capturing')
    a.done()
    expect(a.state).toBe('paused')
    for (let u = t + 60; u < t + 60_000; u += 30) {
      expect(a.update('ready', u)).toEqual({ state: 'paused', progress: 0, fire: false })
    }
    // Re-armed: a new countdown, which fires after a full hold.
    a.reset()
    const from = t + 60_000
    expect(a.update('ready', from)).toEqual({ state: 'countdown', progress: 0, fire: false })
    let firedAt = -1
    for (let u = from + 30; firedAt < 0 && u < from + 3000; u += 30) {
      if (a.update('ready', u).fire) firedAt = u
    }
    expect(firedAt).toBeGreaterThanOrEqual(from + HOLD)
    expect(firedAt).toBeLessThan(from + HOLD + 30)
  })

  test('done(rearmAfterMs) cools down on the update clock, then a fresh countdown', () => {
    // Epoch milliseconds: the cooldown only uses the times given to update.
    const { a, t } = fired()
    a.done(1500)
    // The cooldown starts at the first update after done.
    const doneAt = t + 100
    for (let u = doneAt; u < doneAt + 1500; u += 30) {
      const r = a.update('ready', u)
      expect(r.state).toBe('cooldown')
      expect(r.fire).toBe(false)
    }
    const after = a.update('ready', doneAt + 1500)
    expect(after.state).toBe('countdown')
    expect(after.fire).toBe(false)
    let fired2 = false
    for (let u = doneAt + 1530; u <= doneAt + 1500 + HOLD; u += 30)
      fired2 ||= a.update('ready', u).fire
    expect(fired2).toBe(true)
  })

  test('a failed capture re-arms at once, or cools down with rearmAfterMs', () => {
    const { a, t } = fired()
    a.done(undefined, false)
    expect(a.state).toBe('searching')
    // A full new hold before the next fire.
    expect(a.update('ready', t + 30)).toEqual({ state: 'countdown', progress: 0, fire: false })
    let firedAt = -1
    for (let u = t + 60; firedAt < 0 && u < t + 3000; u += 30) {
      if (a.update('ready', u).fire) firedAt = u
    }
    expect(firedAt).toBeGreaterThanOrEqual(t + 30 + HOLD)
    const c = fired()
    c.a.done(1500, false)
    expect(c.a.state).toBe('cooldown')
  })

  test('done does nothing unless capturing; a reset during the capture wins', () => {
    const a = createAutoCapture()
    a.update('ready', 0)
    a.done()
    expect(a.state).toBe('countdown')
    const f = fired()
    f.a.reset()
    f.a.done()
    expect(f.a.state).toBe('searching')
  })

  test('cancel drops a countdown but keeps a capture that fired and a pause', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 900; t += 30) a.update('ready', t)
    a.cancel()
    expect(a.state).toBe('searching')
    // 300 ms later (within the grace period): the 870 ms counted before are gone.
    expect(a.update('ready', 1200)).toEqual({ state: 'countdown', progress: 0, fire: false })
    const f = fired()
    f.a.cancel()
    expect(f.a.state).toBe('capturing')
    f.a.done()
    f.a.cancel()
    expect(f.a.update('ready', f.t + 5000).state).toBe('paused')
  })

  test('setSensitivity changes the hold but keeps a capture latched', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 600; t += 50) a.update('ready', t)
    a.setSensitivity(1)
    expect(a.update('ready', 600).fire).toBe(true)
    a.setSensitivity(0)
    expect(a.update('ready', 650)).toEqual({ state: 'capturing', progress: 1, fire: false })
  })

  test('sensitivity sets the hold time', () => {
    const a = createAutoCapture()
    a.setSensitivity(1)
    for (let t = 0; t < 600; t += 50) expect(a.update('ready', t).fire).toBe(false)
    expect(a.update('ready', 600).fire).toBe(true)
  })

  test('a sensitivity that is not a number counts as the default', () => {
    // An empty settings field parsed as a number: a NaN hold would never fire, without an error.
    const a = createAutoCapture()
    a.setSensitivity(Number.NaN)
    for (let t = 0; t < HOLD; t += 30) expect(a.update('ready', t).fire).toBe(false)
    expect(a.update('ready', HOLD).fire).toBe(true)
  })

  test('an update that repeats the previous detection never fires', () => {
    const a = createAutoCapture()
    for (let t = 0; t < 1020; t += 30) expect(a.update('ready', t).fire).toBe(false)
    // 990 ms counted; this miss brings it to 1020 but may not fire.
    expect(a.update('ready', 1020, false)).toEqual({ state: 'countdown', progress: 1, fire: false })
    expect(a.update('ready', 1050, false).fire).toBe(false)
    const r = a.update('ready', 1080)
    expect(r).toEqual({ state: 'capturing', progress: 1, fire: true })
  })

  test('a detector slower than 2 per second still completes a countdown', () => {
    for (const interval of [667, 526]) {
      const a = createAutoCapture()
      let firedAt: number | null = null
      for (let t = 0; t <= 20_000 && firedAt === null; t += interval) {
        if (a.update('ready', t).fire) firedAt = t
      }
      expect(firedAt).not.toBeNull()
      expect(firedAt ?? 0).toBeLessThan(2500)
    }
  })

  test('a long pause in the updates still starts a new countdown at a low rate', () => {
    const a = createAutoCapture()
    for (let i = 0; i < 2; i++) a.update('ready', i * 667)
    expect(a.update('ready', 30_000)).toEqual({ state: 'countdown', progress: 0, fire: false })
  })
})

describe('pause (a page taken outside the countdown)', () => {
  test('pauses until reset, or cools down with rearmAfterMs; ignored while capturing', () => {
    const a = createAutoCapture()
    a.update('ready', 0)
    a.pause()
    expect(a.state).toBe('paused')
    for (let t = 33; t <= 5000; t += 33) expect(a.update('ready', t).fire).toBe(false)
    a.reset()
    let fired = false
    for (let t = 5033; t <= 7000 && !fired; t += 33) fired = a.update('ready', t).fire
    expect(fired).toBe(true)
    // While an automatic capture runs, its own done decides.
    a.pause()
    expect(a.state).toBe('capturing')

    const b = createAutoCapture()
    b.pause(2000)
    expect(b.state).toBe('cooldown')
    expect(b.update('ready', 0).state).toBe('cooldown')
    expect(b.update('ready', 1999).state).toBe('cooldown')
    expect(b.update('ready', 2000).state).toBe('countdown')
  })
})
