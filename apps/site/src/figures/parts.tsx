'use client'
// What the figures share.
import type { ReactNode } from 'react'
import { useContext } from 'react'
import { type Hue, TONES } from '@/photos/catalog'
import type { Size } from '@/photos/geometry'
import { HueContext } from '@/components/hue'

/** The color of the page's topic, which is also the one of its figures. */
export function useTones() {
  const hue: Hue = useContext(HueContext)
  return TONES[hue]
}
export const sizeOn = (canvas: HTMLCanvasElement): Size => ({
  width: canvas.clientWidth,
  height: canvas.clientHeight,
})
/** Flashes a picture, as a camera does. `t` goes from 0 to 1. */
export function flash(canvas: HTMLCanvasElement, t: number) {
  if (t < 0 || t > 1) return
  const context = canvas.getContext('2d')!
  context.fillStyle = `rgba(255, 255, 255, ${0.85 * (1 - t)})`
  context.fillRect(0, 0, canvas.width, canvas.height)
}

interface ChoiceProps {
  label: string
  options: readonly string[]
  chosen: number
  onChoose: (index: number) => void
  /** They are names of code. */
  code?: boolean
}
/** One button for each option, and one of them pressed. */
export function Choice({ label, options, chosen, onChoose, code = false }: ChoiceProps) {
  return (
    <div className={code ? 'choice code' : 'choice'} role="group" aria-label={label}>
      {options.map((option, i) => (
        <button type="button" key={option} aria-pressed={i === chosen} onClick={() => onChoose(i)}>
          {option}
        </button>
      ))}
    </div>
  )
}
/** Large words over a picture, and a line under them. */
export function Caption({ words, children }: { words: string; children?: ReactNode }) {
  return (
    <figcaption className="caption">
      <strong>{words}</strong>
      {children && <span>{children}</span>}
    </figcaption>
  )
}
