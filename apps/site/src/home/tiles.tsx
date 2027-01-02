'use client'
// The live tiles of the home page.
import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { type Hue, type Photo, type Point, TONES } from '@/photos/catalog'
import { clamp, cover, mix, type Size } from '@/photos/geometry'
import { drawLetters } from '@/photos/letters'
import { outline, pixelRatio } from '@/photos/painter'
import { pipelineAt, STEP } from '@/photos/pipeline'
import { forgetLetters, hasPainter, useScene, wantsStill } from '@/photos/useScene'

const sizeOn = (canvas: HTMLCanvasElement): Size => ({
  width: canvas.clientWidth,
  height: canvas.clientHeight,
})

interface PhotoTileProps {
  photo: Photo
  hue: Hue
  className?: string
  /** The point of the photo that stays in the middle. */
  at?: Point
  /** How high the dark for the text goes, from 0 to 1. */
  reach?: number
  children: ReactNode
}
/** A dithered photo with text over it. Pointing at it brings the photo's own colors back. */
export function PhotoTile({
  photo,
  hue,
  className = '',
  at = [0.5, 0.5],
  reach = 0.3,
  children,
}: PhotoTileProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const isPointed = useRef(false)
  const color = useRef(0)
  useScene(canvas, (painter, to, time, passed) => {
    const size = painter.sizeOf(photo)
    if (!size) return
    color.current = mix(color.current, isPointed.current ? 1 : 0, 1 - Math.exp(-passed * 5))
    const drift: Point = [at[0] + Math.sin(time * 0.25 + at[0] * 9) * 0.02, at[1]]
    painter.paint(to, {
      photo,
      tones: TONES[hue],
      crop: cover(size, sizeOn(to), drift, 1.12),
      light: 0.16,
      time: time + at[0] * 9,
      color: color.current > 0.01 ? color.current : 0,
      shade: { amount: 0.92, reach },
    })
  })
  const point = (isOver: boolean) => (event: PointerEvent) => {
    isPointed.current = isOver && event.pointerType === 'mouse'
  }
  return (
    <article
      className={`tile photo-tile ${className}`}
      data-hue={hue}
      onPointerEnter={point(true)}
      onPointerLeave={point(false)}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {children}
    </article>
  )
}

/** Seconds on each step, and the part of them that is spent going to the next one. */
const STEP_S = 1.9
const MOVING = 0.38
/** The library's steps in a loop, each with its time. */
export function PipelineTile({ steps }: { steps: readonly { name: string; time: string }[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const clock = useRef(0)
  const [shown, setShown] = useState<number>(STEP.frame)
  useScene(canvas, (painter, to, time, passed) => {
    const size = painter.sizeOf('letter')
    if (!size) return
    clock.current = (clock.current + passed / STEP_S) % 5.6
    const now = wantsStill() ? STEP.decode : clock.current
    const whole = Math.min(STEP.page, Math.floor(now))
    const step = Math.min(STEP.page, whole + clamp((now - whole - 1 + MOVING) / MOVING))
    const { scene, line } = pipelineAt(step, size, sizeOn(to), TONES.green)
    painter.paint(to, { ...scene, time, shade: { amount: 0.85, reach: 0.08 } })
    if (line) outline(to, line.quad, '#fff', line.drawn, line.alpha)
    setShown(Math.round(step))
  })
  const { name, time } = steps[shown]!
  return (
    <article className="tile photo-tile tile-pipeline" data-hue="green">
      <canvas ref={canvas} aria-hidden="true" />
      <p className="step">
        <strong>{name}</strong>
        <span>{time}</span>
      </p>
    </article>
  )
}

/** Light tones over a dark pink, for the large word. */
const ROSE = ['#ff7fbe', '#ffa6d2', '#ffcfe7', '#ffe9f4', '#ffffff']
/** A word as wide as its tile, made of the punch card. */
export function Word({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState<{ letters: HTMLCanvasElement; size: Size } | null>(null)
  useEffect(() => {
    if (!hasPainter() || !box.current) return
    let current: HTMLCanvasElement | undefined
    let isStopped = false
    let width = 0
    const observer = new ResizeObserver(async ([entry]) => {
      if (entry!.contentRect.width === width) return
      width = entry!.contentRect.width
      const next = await drawLetters(text, width, 600, pixelRatio())
      if (isStopped) return
      if (current) forgetLetters(current)
      current = next.letters
      setDrawn(next)
    })
    observer.observe(box.current)
    return () => {
      isStopped = true
      observer.disconnect()
      if (current) forgetLetters(current)
    }
  }, [text])
  useScene(
    canvas,
    (painter, to, time) => {
      const size = painter.sizeOf('punch-card')
      if (!size || !drawn) return
      painter.paint(to, {
        photo: 'punch-card',
        tones: ROSE,
        crop: cover(size, drawn.size, [0.5, 0.45], 1.5),
        letters: drawn.letters,
        light: 0.4,
        fade: 0.25,
        time: time * 2.2,
      })
    },
    { key: `${drawn?.size.width}` },
  )
  return (
    <div ref={box} className="word">
      <h2 className={drawn ? 'sr' : undefined}>{text}</h2>
      <canvas ref={canvas} aria-hidden="true" hidden={!drawn} style={drawn?.size} />
    </div>
  )
}
