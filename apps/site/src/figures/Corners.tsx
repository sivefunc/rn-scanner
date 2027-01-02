'use client'
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react'
import { cornersOf, type Point, type Quad } from '@/photos/catalog'
import { around, clamp, type Crop, quadToCanvas, rectangle } from '@/photos/geometry'
import { useScene } from '@/photos/useScene'
import { sizeOn, useTones } from './parts'

const NAMES = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const
const ARROWS: Record<string, Point> = {
  ArrowLeft: [-0.01, 0],
  ArrowRight: [0.01, 0],
  ArrowUp: [0, -0.01],
  ArrowDown: [0, 0.01],
}

/** The four corners, to drag, and the page straightened with them. They start where the model found them. */
export function Corners() {
  const photo = useRef<HTMLCanvasElement>(null)
  const page = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<SVGSVGElement>(null)
  const crop = useRef<Crop>({ x: 0, y: 0, width: 1, height: 1 })
  const [quad, setQuad] = useState<Quad>(() => cornersOf('letter'))
  const [held, setHeld] = useState(-1)
  const tones = useTones()

  const move = (corner: number, [x, y]: Point) =>
    setQuad((old) => {
      const next = [...old] as [Point, Point, Point, Point]
      next[corner] = [clamp(x, 0.01, 0.99), clamp(y, 0.01, 0.99)]
      return next
    })
  const onDrag = (corner: number, event: PointerEvent) => {
    if (held !== corner) return
    const box = photo.current!.getBoundingClientRect()
    const { x, y, width, height } = crop.current
    move(corner, [
      x + ((event.clientX - box.left) / box.width) * width,
      y + ((event.clientY - box.top) / box.height) * height,
    ])
  }
  const onKey = (corner: number, event: KeyboardEvent) => {
    const step = ARROWS[event.key]
    if (!step) return
    event.preventDefault()
    move(corner, [quad[corner]![0] + step[0], quad[corner]![1] + step[1]])
  }

  useScene(photo, (painter, to, time) => {
    const size = painter.sizeOf('letter')
    if (!size || !overlay.current) return
    const canvas = sizeOn(to)
    crop.current = around(size, canvas, cornersOf('letter'), [0.1, 0.16, 0.9, 0.86])
    painter.paint(to, { photo: 'letter', tones, crop: crop.current, time })
    // The handles follow the picture, whose size only the canvas knows.
    const at = quadToCanvas(quad, crop.current, canvas)
    overlay.current.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`)
    overlay.current
      .querySelector('polygon')!
      .setAttribute('points', at.map((p) => p.join()).join(' '))
    for (const [i, circle] of overlay.current.querySelectorAll('circle').entries()) {
      circle.setAttribute('cx', `${at[i]![0]}`)
      circle.setAttribute('cy', `${at[i]![1]}`)
    }
  })
  useScene(page, (painter, to) => {
    const { width, height } = sizeOn(to)
    const pageHeight = Math.min(height * 0.86, (width * 0.84) / 0.77)
    const pageWidth = pageHeight * 0.77
    const straight = rectangle(
      (width - pageWidth) / 2,
      (height - pageHeight) / 2,
      pageWidth,
      pageHeight,
    )
    painter.paint(to, {
      photo: 'letter',
      tones,
      fade: 1,
      page: { to: straight, from: quad, reveal: 1 },
    })
  })

  return (
    <figure className="figure">
      <div className="duo">
        <div className="pane">
          <canvas ref={photo} aria-hidden="true" />
          <svg ref={overlay} className="handles">
            <polygon />
            {NAMES.map((name, i) => (
              <circle
                key={name}
                r="11"
                tabIndex={0}
                role="button"
                aria-label={`${name}: drag it, or move it with the arrow keys`}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setHeld(i)
                }}
                onPointerMove={(event) => onDrag(i, event)}
                onPointerUp={() => setHeld(-1)}
                onPointerCancel={() => setHeld(-1)}
                onKeyDown={(event) => onKey(i, event)}
              />
            ))}
          </svg>
        </div>
        <div className="pane">
          <canvas ref={page} role="img" aria-label="The page, straightened with those corners" />
        </div>
      </div>
      <pre className="code-block quad">
        <code>
          {NAMES.map((name, i) => (
            <span key={name} className={i === held ? 'held' : undefined}>
              {name.padEnd(11)} {`{ x: `}
              <b>{quad[i]![0].toFixed(3)}</b>, y: <b>{quad[i]![1].toFixed(3)}</b>
              {` }`}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  )
}
