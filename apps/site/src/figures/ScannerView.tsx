'use client'
import { useRef, useState } from 'react'
import { cornersOf } from '@/photos/catalog'
import { clamp, cover, ease, moveQuad, quadToCanvas, rectangle } from '@/photos/geometry'
import { outline, pixelRatio } from '@/photos/painter'
import { useScene, wantsStill } from '@/photos/useScene'
import { flash, sizeOn, useTones } from './parts'

const LOOP_S = 7
/** When each thing happens, in seconds. */
const FOUND_S = 0.9
const CAPTURE_S = 3.4
/** What the example app says, with the texts of its `guidance` prop. */
const wordsAt = (now: number) =>
  now < FOUND_S
    ? 'Point the camera at a page'
    : now < 2.9
      ? 'Hold still…'
      : now < 3.5
        ? 'Capturing…'
        : ''

/** How `DocumentScannerView` looks in a phone: a drawing of it over a real photo and its real corners. */
export function ScannerView() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const shutter = useRef<HTMLElement>(null)
  const clock = useRef(0)
  const [words, setWords] = useState(wordsAt(0))
  const tones = useTones()
  useScene(canvas, (painter, to, _, passed) => {
    const photo = painter.sizeOf('letter')
    if (!photo) return
    clock.current = wantsStill() ? 2 : (clock.current + passed) % LOOP_S
    const now = clock.current
    const size = sizeOn(to)
    const crop = cover(photo, size, [0.5, 0.62])
    const found = quadToCanvas(cornersOf('letter'), crop, size)
    const height = size.height * 0.88
    const width = height * 0.77
    const straight = rectangle((size.width - width) / 2, size.height * 0.06, width, height)
    const done = ease(clamp((now - 3.5) / 0.7))
    painter.paint(to, {
      photo: 'letter',
      tones,
      crop,
      color: 1,
      dim: 0.62 * done,
      page: now > CAPTURE_S ? { to: moveQuad(found, straight, done), reveal: 1 } : undefined,
    })
    if (now > FOUND_S && now < CAPTURE_S) {
      const context = to.getContext('2d')!
      context.save()
      context.scale(pixelRatio(), pixelRatio())
      context.fillStyle = 'rgba(138, 180, 248, .25)'
      context.beginPath()
      for (const [x, y] of found) context.lineTo(x, y)
      context.fill()
      context.restore()
      outline(to, found, '#8ab4f8', clamp((now - FOUND_S) / 0.4))
    }
    flash(to, (now - CAPTURE_S + 0.1) / 0.25)
    setWords(wordsAt(now))
    // The button fills up while the page is held still.
    const held = now < 3.5 ? clamp((now - 1.5) / 1.5) : 0
    if (shutter.current) shutter.current.style.scale = `${1 - held / 2}`
  })
  return (
    <figure className="figure">
      <div className="pane wide phone-pane">
        <div
          className="phone"
          role="img"
          aria-label="The scanner's view: a page outlined in the camera"
        >
          <canvas ref={canvas} />
          <p className="bubble" hidden={!words}>
            {words}
          </p>
          <i className="shutter">
            <b ref={shutter} />
          </i>
        </div>
      </div>
    </figure>
  )
}
