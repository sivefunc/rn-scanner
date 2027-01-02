'use client'
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import type { Topic } from '@/lib/topics'

/** The topics, with the one of this page open. On a phone it is behind the menu button. */
export function Sidebar({ topics, here }: { topics: readonly Topic[]; here: string }) {
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    // The API's list is longer than the screen. Only the sidebar scrolls, not the page.
    const link = nav.current?.querySelector<HTMLElement>('[aria-current]')
    if (!nav.current || !link) return
    const { clientHeight, scrollTop } = nav.current
    const top = link.offsetTop
    if (top < scrollTop || top > scrollTop + clientHeight - 60) {
      nav.current.scrollTop = top - clientHeight / 2
    }
  }, [here])
  return (
    <nav ref={nav} id="sidebar" className="sidebar" aria-label="Topics">
      {topics.map(({ id, title, hue, sections }) => (
        <details
          key={id}
          name="topic"
          data-hue={hue}
          open={sections.some(({ pages }) => pages.some(({ url }) => url === here))}
        >
          <summary>{title}</summary>
          {sections.map((section) => (
            <div key={section.title ?? id}>
              {section.title && <h2>{section.title}</h2>}
              {section.pages.map((page) => (
                <Link
                  key={page.url}
                  href={page.url}
                  aria-current={page.url === here ? 'page' : undefined}
                >
                  {page.title}
                </Link>
              ))}
            </div>
          ))}
        </details>
      ))}
    </nav>
  )
}
