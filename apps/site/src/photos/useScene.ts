'use client'
// The one animation loop of a page: every picture on it registers what it draws.
import { type RefObject, useEffect, useEffectEvent } from 'react'
import { Painter } from './painter'

/** `time` is seconds since the page opened, `passed` since this picture's last frame. */
export type Draw = (
  painter: Painter,
  canvas: HTMLCanvasElement,
  time: number,
  passed: number,
) => void

let painter: Painter | null | undefined
/** The shared painter, or null without WebGL2, where the page keeps its text and its plain colors. */
function shared() {
  if (painter === undefined) {
    try {
      // On a phone it happens with the page in the background: the next frame starts again.
      painter = new Painter(() => (painter = undefined))
    } catch {
      painter = null
    }
  }
  return painter
}

const pictures = new Map<HTMLCanvasElement, (time: number, passed: number) => void>()
/** About 30 frames a second: the movements are slow, and a phone draws several pictures. */
const FRAME_MS = 32
let last = 0
let running = false
function loop(now: number) {
  if (pictures.size === 0) {
    running = false
    return
  }
  requestAnimationFrame(loop)
  if (now - last < FRAME_MS) return
  const passed = Math.min(0.1, (now - last) / 1000)
  last = now
  for (const [canvas, draw] of pictures) {
    const { top, bottom, width } = canvas.getBoundingClientRect()
    if (width > 0 && bottom > -60 && top < innerHeight + 60) draw(now / 1000, passed)
  }
}

/** True when the person asked the system for less motion. */
export const wantsStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Draws in a canvas while it is on the screen. With reduced motion the time stands still: a drawing is then made
 * with a time of `still` seconds, and again only when `key` changes.
 */
export function useScene(
  ref: RefObject<HTMLCanvasElement | null>,
  draw: Draw,
  { still = 2, key = '' }: { still?: number; key?: string } = {},
) {
  const onFrame = useEffectEvent(draw)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !shared()) return
    const stopped = wantsStill()
    pictures.set(canvas, (time, passed) => {
      const brush = shared()
      if (brush) onFrame(brush, canvas, stopped ? still : time, stopped ? 0 : passed)
    })
    if (!running) {
      running = true
      requestAnimationFrame(loop)
    }
    return () => void pictures.delete(canvas)
  }, [ref, still, key])
}
export const hasPainter = () => shared() !== null
export const forgetLetters = (letters: HTMLCanvasElement) => shared()?.forget(letters)
