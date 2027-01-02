'use client'
import { holdMsFor } from '@sivefunc/react-native-scanner/src/logic/autoCapture'
import { useRef, useState } from 'react'
import { cornersOf, type Quad } from '@/photos/catalog'
import { around, clamp, quadToCanvas } from '@/photos/geometry'
import { outline } from '@/photos/painter'
import { useScene, wantsStill } from '@/photos/useScene'
import { Caption, flash, sizeOn, useTones } from './parts'

/** The page moves for this long before it is held. */
const MOVING_S = 0.7

/** The wait before an automatic capture, to feel it. */
export function Hold() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const ring = useRef<SVGCircleElement>(null)
  const clock = useRef(0)
  const [sensitivity, setSensitivity] = useState(0.7)
  const [words, setWords] = useState('Hold still')
  const tones = useTones()
  useScene(
    canvas,
    (painter, to, time, passed) => {
      const photo = painter.sizeOf('punch-card')
      if (!photo) return
      clock.current += passed
      const now = wantsStill() ? MOVING_S + holdMsFor(sensitivity) / 2000 : clock.current
      const wait = holdMsFor(sensitivity) / 1000
      const since = now - MOVING_S - wait
      if (since > 2) clock.current = 0
      const size = sizeOn(to)
      const crop = around(photo, size, cornersOf('punch-card'), [0.07, 0.07, 0.93, 0.7])
      const found = quadToCanvas(cornersOf('punch-card'), crop, size)
      const shake = Math.sin(time * 9) * 5 * clamp(1 - now / 0.6)
      const line = found.map(([x, y]) => [x + shake, y + shake * 0.6]) as unknown as Quad
      painter.paint(to, {
        photo: 'punch-card',
        tones,
        crop: { ...crop, x: crop.x - (shake / size.width) * crop.width },
        time,
        shade: { amount: 0.8, reach: 0.14 },
        page: since > 0 ? { to: found, reveal: 1 } : undefined,
      })
      outline(to, line, '#fff')
      flash(to, since / 0.22)
      if (ring.current)
        ring.current.style.strokeDashoffset = `${1 - clamp((now - MOVING_S) / wait)}`
      setWords(now < MOVING_S ? 'Hold still' : since < 0 ? 'Hold still…' : 'Got it')
    },
    { key: `${sensitivity}` },
  )
  return (
    <figure className="figure">
      <div className="pane wide">
        <canvas ref={canvas} aria-hidden="true" />
        <svg className="ring" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="50" />
          <circle ref={ring} cx="60" cy="60" r="50" pathLength="1" />
        </svg>
        <Caption words={words}>
          the page must be still for {holdMsFor(sensitivity).toFixed(0)} ms
        </Caption>
      </div>
      <label className="slider">
        <span>sensitivity</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={sensitivity}
          onChange={(event) => {
            clock.current = 0.5
            setSensitivity(Number(event.target.value))
          }}
        />
        <output>{sensitivity.toFixed(2)}</output>
      </label>
    </figure>
  )
}
