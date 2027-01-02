'use client'
import { useState } from 'react'
import { Choice } from './parts'

const LOOKS = { color: 'in color', gray: 'in gray', bw: 'in black and white' } as const
const names = Object.keys(LOOKS) as (keyof typeof LOOKS)[]

/** One page with each filter, all three made by the library's C++ core. */
export function Looks() {
  const [chosen, setChosen] = useState(0)
  return (
    <figure className="figure">
      <div className="pane sheet">
        {names.map((name, i) => (
          // The three are there from the start, so that the next one does not wait for its download.
          // Not `next/image`: a static export has no server to resize them.
          <img
            key={name}
            src={`/photos/page-${name}.jpg`}
            alt={`The same page, ${LOOKS[name]}`}
            hidden={i !== chosen}
          />
        ))}
      </div>
      <Choice
        label="The filter of the page"
        options={names.map((name) => `filter="${name}"`)}
        chosen={chosen}
        onChoose={setChosen}
        code
      />
    </figure>
  )
}
