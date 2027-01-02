'use client'
import { useStaticSearch } from 'fumadocs-core/search/client'
import { useRouter } from 'next/navigation'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

/** At most this many results: past them, one more word finds it sooner. */
const MOST = 14

/** The search of the docs, over the page. Its index is one file, downloaded with the first search. */
export function Search() {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const router = useRouter()
  const { search, onSearchChange, data, error } = useStaticSearch()
  const [chosen, setChosen] = useState(0)
  const results = (data?.items ?? [])
    .flatMap((item) => (item.type === 'table' ? item.rows : [item]))
    .slice(0, MOST)

  const open = () => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'k' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      open()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const go = (url: string) => {
    dialog.current?.close()
    router.push(url)
  }
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step && results.length > 0) {
      event.preventDefault()
      const next = (chosen + step + results.length) % results.length
      setChosen(next)
      list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
    const result = results[chosen]
    if (event.key === 'Enter' && result) {
      event.preventDefault()
      go(result.url)
    }
  }
  return (
    <>
      <button type="button" className="search" onClick={open}>
        <span>Search the docs</span>
        <kbd>⌘K</kbd>
      </button>
      {/* A click on the dialog itself is a click outside its content. */}
      <dialog
        ref={dialog}
        className="search-dialog"
        aria-label="Search the docs"
        onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
      >
        <input
          type="search"
          placeholder="Search the docs"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(event) => {
            setChosen(0)
            onSearchChange(event.target.value)
          }}
          onKeyDown={onKey}
        />
        <ul ref={list}>
          {results.map((result, i) => (
            <li key={result.id}>
              <a
                href={result.url}
                data-type={result.type}
                aria-current={i === chosen ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault()
                  go(result.url)
                }}
              >
                {plain(result.content)}
              </a>
            </li>
          ))}
        </ul>
        {error && <p>The search could not be loaded. Check the connection and try again.</p>}
        {data && results.length === 0 && <p>Nothing with those words. Try one fewer.</p>}
      </dialog>
    </>
  )
}
/** A result without the marks of its Markdown. */
const plain = (content: unknown) =>
  String(content)
    .replace(/<\/?mark>|[`*]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
