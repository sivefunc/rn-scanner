// What every page of the benchmarks shares: its menu, its frame, and the sections that its index lists.
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Frame } from '@/components/Frame'
import { Neighbors } from '@/components/Neighbors'
import { Title } from '@/components/Title'
import { Toc } from '@/components/Toc'
import { defaultModel, MODELS } from '@/lib/benchmarks'
import type { Hue, Photo } from '@/photos/catalog'
import { Tips } from './Tips'

interface Entry {
  url: string
  title: string
  hue: Hue
  note?: string
}
const MENU: readonly { title?: string; pages: readonly Entry[] }[] = [
  { pages: [{ url: '/benchmarks', title: 'Overview', hue: 'ink' }] },
  {
    title: 'Models',
    pages: MODELS.map(({ id, name, hue }) => ({
      url: `/benchmarks/${id}`,
      title: name,
      hue,
      note: id === defaultModel.id ? 'default' : undefined,
    })),
  },
  {
    title: 'More',
    pages: [
      { url: '/benchmarks/phone', title: 'On the phone', hue: 'ink' },
      { url: '/benchmarks/numbers', title: 'Every number', hue: 'ink' },
      { url: '/benchmarks/method', title: 'How it is measured', hue: 'ink' },
    ],
  },
]
const ORDER = MENU.flatMap(({ pages }) => pages)

export interface Section {
  id: string
  title: string
  says?: ReactNode
  body?: ReactNode
  /** The title is only for the index and for screen readers. */
  isTitleHidden?: boolean
}
interface Props {
  /** Its address. */
  here: string
  title: string
  description: string
  photos: readonly Photo[]
  /** The colors of the letters, if not the one of the page. */
  hues?: readonly Hue[]
  /** The largest size of the letters. */
  largest?: number
  /** What goes between the title and the first section. */
  lead?: ReactNode
  sections: readonly Section[]
}
export function BenchmarksPage({
  here,
  title,
  description,
  photos,
  hues,
  largest,
  lead,
  sections,
}: Props) {
  const at = ORDER.findIndex(({ url }) => url === here)
  const { hue } = ORDER[at]!
  const sidebar = (
    <nav id="sidebar" className="sidebar" aria-label="Benchmarks">
      {MENU.map((group) => (
        <div key={group.title ?? 'first'}>
          {group.title && <h2>{group.title}</h2>}
          {group.pages.map((page) => (
            <Link
              key={page.url}
              href={page.url}
              data-hue={page.hue}
              aria-current={page.url === here ? 'page' : undefined}
            >
              {page.title}
              {page.note && <small>{page.note}</small>}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  )
  return (
    <Frame hue={hue} section="benchmarks" sidebar={sidebar}>
      <main className="benchmarks">
        <header className="page-head">
          <Title text={title} photos={photos} hues={hues ?? [hue]} largest={largest} />
          <p>{description}</p>
        </header>
        {lead}
        {sections.map((section) => (
          <section key={section.id} id={section.id}>
            <h2 className={section.isTitleHidden ? 'sr' : undefined}>{section.title}</h2>
            {section.says && <p className="says">{section.says}</p>}
            {section.body}
          </section>
        ))}
        <Neighbors previous={ORDER[at - 1]} next={ORDER[at + 1]} />
      </main>
      <Toc
        items={
          sections.length > 1 ? sections.map(({ id, title }) => ({ id, depth: 2, title })) : []
        }
      />
      <Tips />
    </Frame>
  )
}
