'use client'
import { useRef, useState } from 'react'
import { type Answer, ANSWERS, type Photo } from '@/photos/catalog'
import { around, clamp, cover, quadToCanvas, type Size } from '@/photos/geometry'
import { outline, type Painter } from '@/photos/painter'
import { useScene, wantsStill } from '@/photos/useScene'
import { Caption, Choice, sizeOn, useTones } from './parts'

interface Case {
  photo: Photo
  /** The words an app could use for it. */
  words: string
  /** The measure behind the answer. The limits are those of the `balanced` preset. */
  why: (answer: Answer) => string
}
const CASES: readonly Case[] = [
  {
    photo: 'cafe',
    words: 'Point the camera at a page',
    why: () => 'there is no page in this photo',
  },
  {
    photo: 'card-angle',
    words: 'Hold the phone straight over the page',
    why: ({ angle }) => `a corner is off by ${angle} degrees, and 25 is the limit`,
  },
  {
    photo: 'card-dark',
    words: 'More light needed',
    why: ({ brightness }) => `its brightness is ${brightness.toFixed(2)}, and it needs 0.25`,
  },
  {
    photo: 'card-glare',
    words: 'Avoid reflections',
    why: ({ glare }) =>
      `${(glare * 100).toFixed(1)} % of the page is burnt white, and 2 % is the limit`,
  },
  {
    photo: 'card-blurred',
    words: 'Hold steady to focus',
    why: ({ sharpness }) => `its sharpness is ${sharpness}, and it needs 80`,
  },
  { photo: 'punch-card', words: 'Capturing…', why: () => 'nothing is left to fix' },
]
const answerOf = ({ photo }: Case) => ANSWERS[photo]!
const TURN_S = 3

function cropOf(painter: Painter, photo: Photo, canvas: Size) {
  const size = painter.sizeOf(photo)
  const quad = ANSWERS[photo]?.quad
  if (!size) return undefined
  const bottom = canvas.width > canvas.height * 1.3 ? 0.72 : 0.68
  return quad ? around(size, canvas, quad, [0.07, 0.07, 0.93, bottom]) : cover(size, canvas)
}

/** Photos with one thing wrong each, and what the library really said about them. */
export function Advice() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [shown, setShown] = useState({ now: 2, before: 2 })
  /** Seconds since the photo changed. */
  const age = useRef(0)
  /** It goes on by itself until the person chooses one. */
  const [alone, setAlone] = useState(true)
  const tones = useTones()
  const choose = (now: number) => {
    if (now === shown.now) return
    age.current = 0
    setShown({ now, before: shown.now })
  }
  useScene(
    canvas,
    (painter, to, time, passed) => {
      age.current += passed
      if (alone && !wantsStill() && age.current > TURN_S) choose((shown.now + 1) % CASES.length)
      const size = sizeOn(to)
      const current = CASES[shown.now]!
      const previous = CASES[shown.before]!
      const { quad, says } = answerOf(current)
      const crop = cropOf(painter, current.photo, size)
      const since = wantsStill() ? 9 : age.current
      const dissolve = shown.before === shown.now ? 1 : clamp(since / 0.5)
      const found = quad && crop ? quadToCanvas(quad, crop, size) : undefined
      const ready = says === 'ready'
      const common = { tones, time, shade: { amount: 0.82, reach: 0.14 } }
      if (dissolve < 1) {
        const before = { photo: previous.photo, crop: cropOf(painter, previous.photo, size) }
        painter.paint(to, {
          ...common,
          ...before,
          next: { photo: current.photo, tones, crop },
          dissolve,
        })
      } else {
        const page = ready && found ? { to: found, reveal: clamp(since - 0.6) } : undefined
        painter.paint(to, { ...common, photo: current.photo, crop, page })
      }
      if (found && dissolve > 0.6) {
        outline(to, found, ready ? '#fff' : '#ffd84d', clamp((since - 0.35) / 0.4))
      }
    },
    { key: `${shown.now}` },
  )
  const current = CASES[shown.now]!
  return (
    <figure className="figure">
      <div className="pane wide">
        <canvas ref={canvas} aria-hidden="true" />
        <Caption words={current.words}>{current.why(answerOf(current))}</Caption>
      </div>
      <Choice
        label="A photo for each advice"
        options={CASES.map((c) => answerOf(c).says)}
        chosen={shown.now}
        onChoose={(i) => {
          setAlone(false)
          choose(i)
        }}
        code
      />
    </figure>
  )
}
