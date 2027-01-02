import type { ReactNode } from 'react'
import type { Topic } from '@/lib/topics'
import type { Hue } from '@/photos/catalog'
import { Header } from './Header'
import { Colored } from './hue'
import { Sidebar } from './Sidebar'

interface Props {
  hue: Hue
  topics: readonly Topic[]
  /** The address of this page, to mark it. */
  here: string
  /** The page's content and its index. */
  children: ReactNode
}
/** The docs' layout: the topics on the left, the page's index on the right, and the page in the exact middle. */
export function Frame({ hue, topics, here, children }: Props) {
  return (
    <Colored hue={hue} className="page">
      <Header section="docs" />
      <div className="frame">
        <Sidebar topics={topics} here={here} />
        {children}
      </div>
    </Colored>
  )
}
