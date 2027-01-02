'use client'
import { useRef, useState } from 'react'
import { clamp, ease } from '@/photos/geometry'
import { outline } from '@/photos/painter'
import { pipelineAt, STEP } from '@/photos/pipeline'
import { useScene, wantsStill } from '@/photos/useScene'
import { Caption, sizeOn, useTones } from './parts'

const WORDS = ['The camera sees a desk', 'The library finds the page', 'And gives it back straight']
const LOOP_S = 6.2

/** A desk, the page found on it, and the page straight, again and again. */
export function Scan() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const clock = useRef(0)
  const [words, setWords] = useState(0)
  const tones = useTones()
  useScene(canvas, (painter, to, time, passed) => {
    const photo = painter.sizeOf('letter')
    if (!photo) return
    // Without motion: the page found, which is the moment that says the most.
    clock.current = wantsStill() ? 2 : (clock.current + passed / 1.5) % LOOP_S
    const now = clock.current
    const step =
      now < 1
        ? STEP.frame
        : now < 2.6
          ? STEP.model + ease(clamp(now - 1))
          : STEP.decode + ease(clamp((now - 2.6) / 1.1))
    const { scene, line } = pipelineAt(Math.min(STEP.page, step), photo, sizeOn(to), tones)
    painter.paint(to, {
      ...scene,
      // The steps in between are for the figure of the pipeline: here the photo turns to dots and nothing else.
      heat: 0,
      cell: 1,
      color: now < 1 ? 1 - clamp((now - 0.6) / 0.4) : 0,
      shade: { amount: 0.8, reach: 0.06 },
      time,
    })
    if (line && now > 1) outline(to, line.quad, '#fff', line.drawn, line.alpha)
    setWords(now < 1 ? 0 : now < 2.6 ? 1 : 2)
  })
  return (
    <figure className="figure">
      <div className="pane wide">
        <canvas ref={canvas} aria-hidden="true" />
        <Caption words={WORDS[words]!} />
      </div>
    </figure>
  )
}
