import { highlight } from 'fumadocs-core/highlight'
import type { ComponentProps } from 'react'
import { codeTheme } from '@/lib/codeTheme'
import { CopyButton } from './CopyButton'

/** A block of code of a page, which its Markdown already colored. */
export function CodeBlock({ children }: ComponentProps<'pre'>) {
  return (
    <div className="code-block">
      <CopyButton />
      <pre>{children}</pre>
    </div>
  )
}
/** A block of code written in a component. */
export async function Code({ lang, children }: { lang: string; children: string }) {
  return highlight(children, { lang, theme: codeTheme, components: { pre: CodeBlock } })
}
