'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Logo } from '@/components/Logo'

/** The bar over the home page. Over the desk its glass is drawn with it, and past it the glass is the browser's. */
export function HomeHeader() {
  const [isPast, setIsPast] = useState(false)
  useEffect(() => {
    const hero = document.querySelector<HTMLElement>('.hero')!
    const update = () => {
      const isDrawn = hero.dataset.ready !== undefined
      setIsPast(!isDrawn || hero.getBoundingClientRect().bottom <= 60)
    }
    update()
    addEventListener('scroll', update, { passive: true })
    // The desk starts after the page.
    const ready = new MutationObserver(update)
    ready.observe(hero, { attributeFilter: ['data-ready'] })
    return () => {
      removeEventListener('scroll', update)
      ready.disconnect()
    }
  }, [])
  return (
    <header className="home-header" data-glass="26" data-past={isPast}>
      <Link href="/" className="brand">
        <Logo />
        <span>react-native-scanner</span>
      </Link>
      <nav aria-label="Site">
        <a href="#how">How it works</a>
        <a href="#models">Models</a>
        <Link href="/benchmarks">Benchmarks</Link>
        <Link href="/docs">Docs</Link>
      </nav>
      <a className="github" href="https://github.com/sivefunc/react-native-scanner">
        GitHub
      </a>
    </header>
  )
}
