'use client'
import { type ReactNode, useEffect, useState } from 'react'

interface Item {
  id: string
  depth: number
  title: ReactNode
}
/** How far from the top a heading counts as being read, in pixels: under the header. */
const READING_AT = 150

/** The page's index, which marks the part that is being read, and what else can be done with the page. */
export function Toc({ items, children }: { items: readonly Item[]; children?: ReactNode }) {
  const [reading, setReading] = useState('')
  const ids = items.map(({ id }) => id).join()
  useEffect(() => {
    const update = () => {
      const passed = ids
        .split(',')
        .filter(
          (id) =>
            (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < READING_AT,
        )
      setReading(passed.at(-1) ?? '')
    }
    update()
    addEventListener('scroll', update, { passive: true })
    return () => removeEventListener('scroll', update)
  }, [ids])
  return (
    <aside className="toc">
      {items.length > 0 && (
        <nav aria-labelledby="toc-title">
          <h2 id="toc-title">On this page</h2>
          {items
            .filter(({ depth }) => depth <= 3)
            .map(({ id, depth, title }) => (
              <a
                key={id}
                href={`#${id}`}
                data-depth={depth}
                aria-current={id === reading ? 'true' : undefined}
              >
                {title}
              </a>
            ))}
        </nav>
      )}
      {children && <div className="page-tools">{children}</div>}
    </aside>
  )
}
