'use client'
import { type ReactNode, useState } from 'react'
import { Choice } from '@/figures/parts'

/** One of several drawings at a time, all of them made with the page. */
export function Panels({
  label,
  options,
  children,
}: {
  label: string
  options: readonly string[]
  children: readonly ReactNode[]
}) {
  const [chosen, setChosen] = useState(0)
  return (
    <>
      <Choice label={label} options={options} chosen={chosen} onChoose={setChosen} />
      {children.map((panel, i) => (
        <div key={options[i]} hidden={i !== chosen}>
          {panel}
        </div>
      ))}
    </>
  )
}
