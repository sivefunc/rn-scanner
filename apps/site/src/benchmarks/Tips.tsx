'use client'
import { useEffect, useRef, useState } from 'react'

/** The distance from the pointer and from the edges of the window, in pixels. */
const GAP = 14
const MARGIN = 8

/** Shows the `data-tip` of what is under the pointer, or has the keyboard's focus. */
export function Tips() {
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    const place = (x: number, y: number) => {
      if (!box.current) return
      const { offsetWidth, offsetHeight } = box.current
      const left = Math.min(Math.max(MARGIN, x + GAP), innerWidth - offsetWidth - MARGIN)
      box.current.style.translate = `${left}px ${Math.max(MARGIN, y - offsetHeight - GAP)}px`
    }
    const tipOf = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null
    const onMove = (event: PointerEvent) => {
      setText(tipOf(event.target)?.dataset.tip ?? '')
      place(event.clientX, event.clientY)
    }
    const onFocus = (event: FocusEvent) => {
      const element = tipOf(event.target)
      // Only for the keyboard: a click also gives focus, and the pointer already has its own.
      if (!element?.matches(':focus-visible')) return
      setText(element.dataset.tip!)
      const { left, width, top } = element.getBoundingClientRect()
      requestAnimationFrame(() => place(left + width / 2, top))
    }
    const hide = () => setText('')
    document.addEventListener('pointermove', onMove)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', hide)
    document.documentElement.addEventListener('pointerleave', hide)
    return () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', hide)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])
  return (
    <div ref={box} className="tip" role="status" data-shown={text !== ''}>
      {text}
    </div>
  )
}
