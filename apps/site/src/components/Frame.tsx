import type { ReactNode } from 'react'
import type { Hue } from '@/photos/catalog'
import { Header } from './Header'
import { Colored } from './hue'

interface Props {
  hue: Hue
  section: 'docs' | 'benchmarks'
  sidebar: ReactNode
  /** The page's content and its index. */
  children: ReactNode
}
/** The layout of the docs and the benchmarks: a menu on the left, an index on the right, and the page in the middle. */
export function Frame({ hue, section, sidebar, children }: Props) {
  return (
    <Colored hue={hue} className="page">
      <Header section={section} />
      <div className="frame">
        {sidebar}
        {children}
      </div>
    </Colored>
  )
}
