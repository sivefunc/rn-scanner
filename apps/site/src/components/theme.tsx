'use client'
// Light or dark: what the person chose here, or else what the system says. It is `data-theme` of the document.
import { useSyncExternalStore } from 'react'

const KEY = 'theme'
const isDark = () => document.documentElement.dataset.theme === 'dark'

/** Runs before the page is drawn, so that it does not flash in the other theme. */
export const THEME_SCRIPT = `{
  const system = matchMedia('(prefers-color-scheme: dark)')
  const set = () => {
    let chosen = null
    try { chosen = localStorage.getItem('${KEY}') } catch {}
    document.documentElement.dataset.theme = chosen ?? (system.matches ? 'dark' : 'light')
  }
  set()
  system.addEventListener('change', set)
}`

function subscribe(listener: () => void) {
  const observer = new MutationObserver(listener)
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
/** Whether the page is dark now. The server answers light, and the browser corrects it at once. */
export const useDark = () => useSyncExternalStore(subscribe, isDark, () => false)

export function ThemeButton() {
  return (
    <button
      type="button"
      className="theme"
      aria-label="Switch between light and dark"
      onClick={() => {
        const next = isDark() ? 'light' : 'dark'
        document.documentElement.dataset.theme = next
        try {
          localStorage.setItem(KEY, next)
        } catch {
          // Without storage the choice lasts until the page is closed.
        }
      }}
    />
  )
}
