// What the docs' Markdown becomes: its elements, and the figures a page can have by name.
import Link from 'next/link'
import type { MDXComponents } from 'mdx/types'
import type { ComponentProps } from 'react'
import { Advice } from '@/figures/Advice'
import { Corners } from '@/figures/Corners'
import { Hold } from '@/figures/Hold'
import { Looks } from '@/figures/Looks'
import { Scan } from '@/figures/Scan'
import { ScannerView } from '@/figures/ScannerView'
import { Models, Steps } from '@/figures/server'
import { CodeBlock } from './Code'

function Anchor({ href = '', ...props }: ComponentProps<'a'>) {
  if (href.startsWith('#')) return <a href={href} {...props} />
  if (href.startsWith('/')) return <Link href={href} {...props} />
  return <a href={href} target="_blank" rel="noopener" {...props} />
}
/** A heading links to itself, for sharing that part. */
const heading = (Tag: 'h2' | 'h3' | 'h4') =>
  function Heading({ id, children, ...props }: ComponentProps<'h2'>) {
    return (
      <Tag id={id} {...props}>
        {id ? <a href={`#${id}`}>{children}</a> : children}
      </Tag>
    )
  }
/** A wide table moves inside its box, not the page. */
const Table = (props: ComponentProps<'table'>) => (
  <div className="table-box">
    <table {...props} />
  </div>
)

export const mdxComponents: MDXComponents = {
  a: Anchor,
  h2: heading('h2'),
  h3: heading('h3'),
  h4: heading('h4'),
  pre: CodeBlock,
  table: Table,
  Advice,
  Corners,
  Hold,
  Looks,
  Models,
  Scan,
  ScannerView,
  Steps,
}
