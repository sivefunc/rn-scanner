'use client'
import { createContext, type ReactNode } from 'react'
import type { Hue } from '@/photos/catalog'

/** The color of the page. Pictures need its name; everything else uses the CSS variables `--c0` to `--c4`. */
export const HueContext = createContext<Hue>('ink')

/** A page, or a part of one, in a color. */
export function Colored({
  hue,
  className,
  children,
}: {
  hue: Hue
  className?: string
  children: ReactNode
}) {
  return (
    <HueContext value={hue}>
      <div data-hue={hue} className={className}>
        {children}
      </div>
    </HueContext>
  )
}
