'use client'
import { type ReactNode, useRef, useState } from 'react'
import { outline } from '@/photos/painter'
import { pipelineAt, STEP } from '@/photos/pipeline'
import { useScene, wantsStill } from '@/photos/useScene'
import { Caption, Choice, sizeOn, useTones } from './parts'

export interface StepInfo {
  name: string
  /** Milliseconds, as text. */
  ms: string
  says: string
  /** The code of the step, with its colors. */
  code: ReactNode
}
/** Seconds on each step while it goes on by itself, and the steps it advances in a second. */
const STAY_S = 3.4
const SPEED = 1.3

/** The five steps of a page, one at a time, with the code of each one. */
export function StepsPlayer({ steps }: { steps: readonly StepInfo[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const at = useRef(0)
  const left = useRef(2.4)
  const [target, setTarget] = useState(0)
  const [alone, setAlone] = useState(true)
  const tones = useTones()
  useScene(
    canvas,
    (painter, to, time, passed) => {
      const photo = painter.sizeOf('letter')
      if (!photo) return
      const gap = target - at.current
      const moved = Math.sign(gap) * Math.min(Math.abs(gap), passed * SPEED)
      at.current = wantsStill() || Math.abs(gap) < 0.005 ? target : at.current + moved
      if (alone && !wantsStill() && at.current === target) {
        left.current -= passed
        if (left.current < 0) {
          left.current = STAY_S
          if (target === STEP.page) at.current = 0
          setTarget((target + 1) % steps.length)
        }
      }
      const { scene, line } = pipelineAt(at.current, photo, sizeOn(to), tones)
      painter.paint(to, { ...scene, time, shade: { amount: 0.8, reach: 0.1 } })
      if (line) outline(to, line.quad, '#fff', line.drawn, line.alpha)
    },
    { key: `${target}` },
  )
  const step = steps[target]!
  return (
    <figure className="figure">
      <div className="pane wide">
        <canvas ref={canvas} aria-hidden="true" />
        <Caption words={`${step.ms} ms`}>{step.says}</Caption>
      </div>
      <Choice
        label="The step"
        options={steps.map(({ name }) => name)}
        chosen={target}
        onChoose={(i) => {
          setAlone(false)
          setTarget(i)
        }}
      />
      <div className="step-code">{step.code}</div>
    </figure>
  )
}
