'use client'
import { useEffect, useRef, useState } from 'react'
import { type Hue, onDark, type Photo, TONES } from '@/photos/catalog'
import { clamp, cover, ease, type Size } from '@/photos/geometry'
import { drawLetters } from '@/photos/letters'
import { pixelRatio } from '@/photos/painter'
import { forgetLetters, hasPainter, useScene, wantsStill } from '@/photos/useScene'
import { useDark } from './theme'

/** Each photo stays this long, and the last part of it dissolves into the next one. */
const TURN_S = 4.6
const DISSOLVE_S = 1.3

interface Props {
  text: string
  photos: readonly Photo[]
  /** One color, or one for each photo. */
  hues: readonly Hue[]
  /** The largest size of the letters, in pixels, on a wide screen. */
  largest?: number
}

/**
 * The page's title. The `h1` is real text, and the letters made of photos are drawn in a canvas over it. Until they
 * are ready, and without WebGL2, the text itself is what shows.
 */
export function Title({ text, photos, hues, largest = 236 }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState<{ letters: HTMLCanvasElement; size: Size } | null>(null)
  /** The first photo is here, and with it the letters. */
  const [isPainted, setIsPainted] = useState(false)
  const dark = useDark()

  useEffect(() => {
    if (!hasPainter() || !box.current) return
    let current: HTMLCanvasElement | undefined
    let stopped = false
    let width = 0
    const observer = new ResizeObserver(async ([entry]) => {
      if (entry!.contentRect.width === width) return
      width = entry!.contentRect.width
      const limit = innerWidth < 860 ? Math.min(104, largest / 2) : largest
      const next = await drawLetters(text, width, limit, pixelRatio())
      if (stopped) return
      if (current) forgetLetters(current)
      current = next.letters
      setDrawn(next)
    })
    observer.observe(box.current)
    return () => {
      stopped = true
      observer.disconnect()
      if (current) forgetLetters(current)
      setDrawn(null)
    }
  }, [text, largest])

  const key = `${text}${drawn?.size.width}${dark}`
  useScene(
    canvas,
    (painter, to, time) => {
      if (!drawn) return
      const turn = time / TURN_S
      const index = Math.floor(turn) % photos.length
      const sceneOf = (i: number) => {
        const photo = photos[i % photos.length]!
        const hue = hues[i % hues.length]!
        const size = painter.sizeOf(photo)
        // The photo drifts slowly behind the letters.
        const at = [
          0.5 + Math.sin(time / 7 + i * 2) * 0.09,
          0.5 + Math.cos(time / 9 + i) * 0.07,
        ] as const
        return {
          photo,
          tones: dark ? onDark(hue) : TONES[hue],
          crop: size && cover(size, drawn.size, at, 1.2),
        }
      }
      const late = (turn % 1) * TURN_S - (TURN_S - DISSOLVE_S)
      const painted = painter.paint(to, {
        ...sceneOf(index),
        next: sceneOf(index + 1),
        dissolve: wantsStill() ? 0 : ease(clamp(late / DISSOLVE_S)),
        letters: drawn.letters,
        // Dark letters on a light page, and light ones on a dark page.
        fade: dark ? 0.24 : 0.55,
        light: 0.34,
        time: time * 1.6,
      })
      if (painted) setIsPainted(true)
    },
    { still: 0, key },
  )

  return (
    <div ref={box} className="title-box">
      <h1 className={isPainted ? 'sr' : 'title'}>{text}</h1>
      <canvas
        ref={canvas}
        aria-hidden="true"
        hidden={!drawn}
        className={isPainted ? undefined : 'waiting'}
        style={drawn?.size}
      />
    </div>
  )
}
