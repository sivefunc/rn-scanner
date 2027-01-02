'use client'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

/** Opens the sidebar on a phone, where it does not fit next to the page. */
export function MenuButton() {
  const path = usePathname()
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  // Going to another page closes it.
  const isOpen = openedAt === path
  useEffect(() => {
    document.documentElement.toggleAttribute('data-menu', isOpen)
    return () => document.documentElement.removeAttribute('data-menu')
  }, [isOpen])
  return (
    <button
      type="button"
      className="menu"
      aria-expanded={isOpen}
      aria-controls="sidebar"
      onClick={() => setOpenedAt(isOpen ? null : path)}
    >
      {isOpen ? 'Close' : 'Menu'}
    </button>
  )
}
