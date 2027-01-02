'use client'
import { type ReactNode, useState } from 'react'

export interface ModelRow {
  id: string
  name: string
  /** Percent of the 350 real photos where the page was right. */
  right: number
  /** Milliseconds for one detection on the phone, or null if it was not measured there. */
  ms: number | null
  megabytes: number
  /** The line that imports its manifest, with its colors. */
  code: ReactNode
}
/** The value with a bar: `most` is the value of a full one. */
function Measure({ value, most, text }: { value: number | null; most: number; text: string }) {
  if (value === null) return <span className="measure">not measured</span>
  return (
    <span className="measure">
      {/* A full bar leaves room for the number after it. */}
      <i style={{ width: `${(value / most) * 60}%` }} />
      {text}
    </span>
  )
}

/** The models side by side. Choosing one shows the line of code that changes. */
export function ModelTable({ models }: { models: readonly ModelRow[] }) {
  const [chosen, setChosen] = useState(0)
  return (
    <figure className="figure">
      <div className="models" role="radiogroup" aria-label="Model">
        <p aria-hidden="true">
          <span />
          <span>Real photos right</span>
          <span>One detection, budget phone</span>
          <span>File</span>
        </p>
        {models.map(({ id, name, right, ms, megabytes }, i) => (
          <button
            type="button"
            role="radio"
            aria-checked={i === chosen}
            key={id}
            onClick={() => setChosen(i)}
          >
            <b>{name}</b>
            <Measure value={right} most={50} text={`${right.toFixed(0)} %`} />
            <Measure value={ms} most={130} text={`${ms?.toFixed(0)} ms`} />
            <Measure value={megabytes} most={90} text={`${megabytes.toFixed(1)} MB`} />
          </button>
        ))}
      </div>
      {models[chosen]!.code}
    </figure>
  )
}
