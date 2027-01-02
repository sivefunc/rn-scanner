'use client'
// The desk with six pages on it. An outline finds one, scans it from top to bottom, and sends it straight to the tray.
// It goes on by itself, and with a mouse the page under the pointer is the next one.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { Point, Quad } from '@/photos/catalog'
import { clamp, ease, mix, moveQuad, rectangle, squareTo } from '@/photos/geometry'
import { wantsStill } from '@/photos/useScene'
import { Desk, type Glass, type Sheet, SHEETS, toDesk, toScreen, type View } from './desk'
import { HomeHeader } from './HomeHeader'
import { PAPER } from './papers'

const INSTALL = 'npm install @sivefunc/react-native-scanner'
/** Where the pages are in their part of the desk, from 0 to 1, and how much each one is turned. */
const PLACES: Record<'wide' | 'small', readonly Point[]> = {
  wide: [
    [0.22, 0.31],
    [0.53, 0.27],
    [0.83, 0.34],
    [0.3, 0.7],
    [0.6, 0.67],
    [0.86, 0.72],
  ],
  small: [
    [0.2, 0.24],
    [0.76, 0.2],
    [0.49, 0.42],
    [0.2, 0.7],
    [0.79, 0.68],
    [0.5, 0.86],
  ],
}
const TURNS = [-0.16, 0.2, -0.1, 0.13, -0.24, 0.1]
/** Seconds: the outline waits on a page, the scan goes down it, and the page is shown straight and then sent away. */
const HOLD_S = 0.62
const SCAN_S = 0.75
const STRAIGHTEN_S = 0.55
const SHOW_S = 0.4
const REST_S = 1.1
/** After the pointer stops, the scanner goes on by itself in this long. */
const POINTER_MS = 2600

/** The CSS transform that puts a box of `width` by `height` on a quad. */
function onQuad(quad: Quad, width: number, height: number): string {
  const [a, b, c, d, e, f, g, h] = squareTo(quad)
  const cells = [a! / width, d! / width, 0, g! / width, b! / height, e! / height, 0, h! / height]
  return `matrix3d(${[...cells, 0, 0, 1, 0, c, f, 0, 1].join()})`
}
/** Whether a point is inside a quad, by the sides a line from it crosses. */
function isInside(quad: Quad, [x, y]: Point): boolean {
  let inside = false
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [ax, ay] = quad[i]!
    const [bx, by] = quad[j]!
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/** Runs the desk in its elements until the function it returns is called. */
function play(hero: HTMLElement, desk: Desk, say: (count: number, words: string) => void) {
  const outline = hero.querySelector<SVGSVGElement>('.hero-outline')!
  const polygon = outline.querySelector('polygon')!
  const dots = outline.querySelectorAll('circle')
  const flying = hero.querySelector<HTMLElement>('.hero-flying')!
  const slots = [...hero.querySelectorAll<HTMLElement>('.hero-slots span')]
  const glassParts = [...document.querySelectorAll<HTMLElement>('[data-glass]')]
  const isStill = wantsStill()

  let view!: View & { sheets: Sheet[] }
  let count = 0
  let current = -1
  let held = 0
  let rest = 0.9
  let isShown = true
  let isStopped = false
  let opacity = 0
  let quad: Quad = rectangle(0, 0, 1, 1)
  const pointer = { at: [-1, -1] as Point, until: 0 }
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const deal = () => {
    const { width, height, zone, isSmall } = view
    const first = Math.floor(Math.random() * SHEETS)
    view.sheets = PLACES[isSmall ? 'small' : 'wide'].map(([u, v], i) => {
      const [x, y] = toDesk(zone[0] + u * zone[2], zone[1] + v * zone[3], width, height)
      return { x, y, angle: TURNS[i]!, paper: (i + first) % SHEETS, scanned: 0 }
    })
    for (const slot of slots) slot.replaceChildren()
    count = 0
    current = -1
    rest = 0.9
    say(0, isSmall || isStill ? 'Scanning the desk' : 'Point at a page to scan it')
  }
  const measure = () => {
    const { clientWidth: width, clientHeight: height } = hero
    const isSmall = width < 860
    view = {
      width,
      height,
      isSmall,
      zone: isSmall
        ? [0, height * 0.58, width, height * 0.36]
        : [width * 0.46, 0, width * 0.54, height],
      halfWidth: isSmall ? Math.min(50, width * 0.12) : clamp(width * 0.061, 66, 104),
      sheets: [],
      glass: [],
    }
    deal()
  }
  const cornersOf = ({ x, y, angle }: Sheet): Quad => {
    const { width, height, halfWidth } = view
    const halfHeight = (halfWidth * PAPER.height) / PAPER.width
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    return rectangle(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2).map(([a, b]) =>
      toScreen(x + a * cos - b * sin, y + a * sin + b * cos, width, height),
    ) as unknown as Quad
  }

  /** Takes a scanned page off the desk: it straightens, and goes to the next place of the tray. */
  const send = (sheet: Sheet) => {
    const from = cornersOf(sheet)
    const canvas = document.createElement('canvas')
    canvas.width = PAPER.width / 2
    canvas.height = PAPER.height / 2
    const { width: w, height: h } = canvas
    canvas.getContext('2d')!.drawImage(desk.papers[sheet.paper]!, 0, 0, w, h)
    const slot = slots[count]!
    count++
    say(count, count === SHEETS ? 'Desk clear' : 'Scanned and straightened')
    const arrive = () => {
      canvas.style.transform = ''
      slot.append(canvas)
      if (count === SHEETS) timers.add(setTimeout(deal, 2200))
    }
    if (isStill) {
      arrive()
      return
    }
    flying.append(canvas)
    const { width, height, halfWidth } = view
    const tall = halfWidth * 3.5
    const wide = (tall * PAPER.width) / PAPER.height
    const middle = [(from[0][0] + from[2][0]) / 2, (from[0][1] + from[2][1]) / 2] as const
    const straight = rectangle(
      clamp(middle[0], tall / 2, width - tall * 0.45) - wide / 2,
      clamp(middle[1], tall * 0.55, height - tall * 0.55) - tall / 2,
      wide,
      tall,
    )
    const start = performance.now()
    const step = (now: number) => {
      if (isStopped) return
      const t = (now - start) / 1000
      if (t > STRAIGHTEN_S * 2 + SHOW_S) {
        arrive()
        return
      }
      const box = slot.getBoundingClientRect()
      const origin = hero.getBoundingClientRect()
      const end = rectangle(box.left - origin.left, box.top - origin.top, box.width, box.height)
      const shown = moveQuad(from, straight, ease(clamp(t / STRAIGHTEN_S)))
      const leaving = ease(clamp((t - STRAIGHTEN_S - SHOW_S) / STRAIGHTEN_S))
      canvas.style.transform = onQuad(moveQuad(shown, end, leaving), w, h)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  /** Chooses a page: the one under the pointer, or the next one when nobody points. */
  const choose = (isPointing: boolean) => {
    const { sheets } = view
    if (isPointing) {
      current = sheets.findIndex((s) => s.scanned === 0 && isInside(cornersOf(s), pointer.at))
    } else if (rest === 0 && !isStill) {
      current = sheets.findIndex(({ scanned }) => scanned === 0)
    }
    held = 0
  }
  const scan = (isPointing: boolean, passed: number) => {
    const sheet = view.sheets[current]!
    held += passed
    if (isPointing && sheet.scanned === 0 && !isInside(cornersOf(sheet), pointer.at)) {
      current = -1
    } else if (held > HOLD_S) {
      if (sheet.scanned === 0) say(count, 'Hold still…')
      sheet.scanned = Math.min(1, sheet.scanned + passed / SCAN_S)
      if (sheet.scanned === 1) {
        send(sheet)
        current = -1
        rest = isPointing ? 0 : REST_S
      }
    }
  }
  const drawOutline = (passed: number) => {
    const sheet = view.sheets[current]
    opacity = mix(opacity, sheet ? 1 : 0, 1 - Math.exp(-passed * (sheet ? 12 : 5)))
    if (sheet) quad = moveQuad(quad, cornersOf(sheet), 1 - Math.exp(-passed * 15))
    outline.style.opacity = `${opacity}`
    polygon.setAttribute('points', quad.map((corner) => corner.join()).join(' '))
    for (const [i, dot] of dots.entries()) {
      dot.setAttribute('cx', `${quad[i]![0]}`)
      dot.setAttribute('cy', `${quad[i]![1]}`)
    }
  }
  const glassOn = (): Glass[] => {
    const origin = hero.getBoundingClientRect()
    return glassParts.flatMap((part) => {
      const box = part.getBoundingClientRect()
      if (box.width === 0 || box.bottom < origin.top || box.top > origin.bottom) return []
      const [halfWidth, halfHeight] = [box.width / 2, box.height / 2]
      const x = box.left - origin.left + halfWidth
      const y = box.top - origin.top + halfHeight
      return [{ x, y, halfWidth, halfHeight, radius: Number(part.dataset.glass) }]
    })
  }

  let last = performance.now()
  const frame = (now: number) => {
    if (isStopped) return
    requestAnimationFrame(frame)
    const passed = Math.min(0.04, (now - last) / 1000)
    last = now
    if (!isShown) return
    const isPointing = now < pointer.until
    rest = Math.max(0, rest - passed)
    if (current < 0) choose(isPointing)
    else scan(isPointing, passed)
    drawOutline(passed)
    desk.draw({ ...view, glass: glassOn() })
  }

  measure()
  const resized = new ResizeObserver(() => {
    if (hero.clientWidth !== view.width || hero.clientHeight !== view.height) measure()
  })
  resized.observe(hero)
  const seen = new IntersectionObserver(([entry]) => {
    isShown = entry!.isIntersecting
  })
  seen.observe(hero)
  const onPointer = (event: PointerEvent) => {
    // A finger that scrolls is not pointing, and one that taps is.
    if (event.type === 'pointermove' && event.pointerType !== 'mouse') return
    const { left, top } = hero.getBoundingClientRect()
    pointer.at = [event.clientX - left, event.clientY - top]
    pointer.until = performance.now() + POINTER_MS
  }
  hero.addEventListener('pointermove', onPointer)
  hero.addEventListener('pointerdown', onPointer)
  hero.dataset.ready = ''
  requestAnimationFrame(frame)
  return () => {
    isStopped = true
    resized.disconnect()
    seen.disconnect()
    for (const timer of timers) clearTimeout(timer)
    hero.removeEventListener('pointermove', onPointer)
    hero.removeEventListener('pointerdown', onPointer)
  }
}

export function Hero() {
  const hero = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [tray, setTray] = useState({ count: 0, words: 'Scanning the desk' })
  const [isCopied, setIsCopied] = useState(false)

  useEffect(() => {
    const to = canvas.current!
    let desk: Desk | undefined
    let stop: (() => void) | undefined
    let isGone = false
    const pause = () => {
      stop?.()
      stop = undefined
      delete hero.current?.dataset.ready
    }
    const start = () => {
      if (isGone) return
      desk = Desk.create(to, wood)
      if (desk) stop = play(hero.current!, desk, (count, words) => setTray({ count, words }))
    }
    // A browser can take the context away, on a phone for example while the page is in the background, and give it
    // back later if it is asked to.
    const onLost = (event: Event) => {
      event.preventDefault()
      pause()
    }
    to.addEventListener('webglcontextlost', onLost)
    to.addEventListener('webglcontextrestored', start)
    const wood = new Image()
    wood.src = '/photos/wood.jpg'
    // Without the wood the hero keeps its color and its text.
    wood.decode().then(start, () => {})
    return () => {
      isGone = true
      to.removeEventListener('webglcontextlost', onLost)
      to.removeEventListener('webglcontextrestored', start)
      pause()
      // React's strict mode runs this effect twice with one canvas, which has to keep its context.
      setTimeout(() => !to.isConnected && desk?.release())
    }
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL)
    } catch {
      return
    }
    setIsCopied(true)
    setTimeout(() => setIsCopied(false), 1300)
  }
  return (
    <>
      <HomeHeader />
      <section ref={hero} className="hero" data-hue="pink">
        <canvas ref={canvas} aria-hidden="true" />
        <div className="hero-copy">
          <h1>A document scanner for React Native</h1>
          <p>
            It finds the page in the camera, waits until it is sharp and still, and gives it back
            straight. iPhone, Android and web run the same C++ and the same model, on the device.
          </p>
          <div className="actions">
            <Link href="/docs/quick-start" className="button">
              Get started
            </Link>
            <button type="button" className="glass-button" data-glass="25" onClick={copy}>
              <code>{isCopied ? 'Copied' : INSTALL}</code>
            </button>
          </div>
        </div>
        <svg className="hero-outline" aria-hidden="true">
          <polygon />
          {[0, 1, 2, 3].map((corner) => (
            <circle key={corner} r="6" />
          ))}
        </svg>
        <div className="hero-flying" aria-hidden="true" />
        <div className="hero-tray" data-glass="22" aria-hidden="true">
          <div className="hero-slots">
            {Array.from({ length: SHEETS }, (_, i) => (
              <span key={i} />
            ))}
          </div>
          <p>
            <b>
              {tray.count}/{SHEETS}
            </b>
            <span>{tray.words}</span>
          </p>
        </div>
      </section>
    </>
  )
}
