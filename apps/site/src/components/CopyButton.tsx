'use client'
import { useRef, useState } from 'react'

/** Says "Copied" for a moment after `copy`, and nothing when the browser does not allow it. */
function useCopy() {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const copy = async (text: string | Promise<string>) => {
    try {
      await navigator.clipboard.writeText(await text)
    } catch {
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1300)
  }
  return { copied, copy }
}

/** Copies the block of code it is in. */
export function CopyButton() {
  const { copied, copy } = useCopy()
  return (
    <button
      type="button"
      className="copy"
      onClick={(event) =>
        copy(event.currentTarget.parentElement!.querySelector('pre')!.textContent ?? '')
      }
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}
/** Copies a page as Markdown, from the file of it that the site also has for agents. */
export function CopyPage({ url }: { url: string }) {
  const { copied, copy } = useCopy()
  return (
    <button type="button" onClick={() => copy(fetch(url).then((response) => response.text()))}>
      {copied ? 'Copied' : 'Copy as Markdown'}
    </button>
  )
}
