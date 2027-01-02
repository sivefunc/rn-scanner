// The charts of the benchmarks, drawn when the site is built. With `only`, one model has its color and the others are
// gray; without it each one has its own.
import {
  CAPTURE,
  type Model,
  MODELS,
  percent,
  realPhotosRight,
  SIZES,
  SOAK,
  type TILTS,
} from '@/lib/benchmarks'
import { Squares } from './Squares'

const colorOf = (model: Model, only?: Model) =>
  !only ? model.color : only === model ? 'var(--mark)' : 'var(--mute)'
const path = (points: readonly (readonly [number, number])[]) =>
  points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

/** Real photos right against the time of one detection on the phone. */
export function AccuracyAgainstSpeed({ only }: { only?: Model }) {
  const [width, height, left, bottom] = [1000, 430, 52, 46]
  const x = (milliseconds: number) => left + (milliseconds / 140) * (width - left - 24)
  const y = (share: number) => height - bottom - (share / 50) * (height - bottom - 20)
  const notMeasured = MODELS.filter(({ phone }) => !phone)
  // Where each name goes, so that none is over a line or another mark.
  const names: Partial<Record<Model['id'], [dx: number, dy: number, anchor: 'start' | 'middle']>> =
    {
      'docaligner-fastvit-t8': [0, 36, 'middle'],
      'docaligner-lcnet100': [22, 5, 'start'],
      'makeacopy-docquad': [0, -24, 'middle'],
      'docaligner-lcnet050': [22, 5, 'start'],
    }
  return (
    <div className="chart-box">
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Percent of the real photos right, against milliseconds for one detection"
      >
        {[0, 10, 20, 30, 40, 50].map((share) => (
          <g key={share}>
            <line className="grid" x1={left} x2={width - 24} y1={y(share)} y2={y(share)} />
            <text x={left - 12} y={y(share) + 5} textAnchor="end">
              {share}
              {share === 50 && ' %'}
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100, 120, 140].map((milliseconds) => (
          <text key={milliseconds} x={x(milliseconds)} y={height - 14} textAnchor="middle">
            {milliseconds}
            {milliseconds === 140 && ' ms'}
          </text>
        ))}
        {notMeasured.map((model) => {
          const at = y(realPhotosRight(model))
          return (
            <g key={model.id}>
              <line
                x1={left}
                x2={width - 24}
                y1={at}
                y2={at}
                stroke={colorOf(model, only)}
                strokeWidth="2"
                strokeDasharray="6 4"
              />
              <text className="name" x={left + 8} y={at - 10}>
                {model.name}: {realPhotosRight(model).toFixed(0)} %, not measured on a phone
              </text>
            </g>
          )
        })}
        {MODELS.map((model) => {
          if (!model.phone) return null
          const { inferMs, perSecond, memoryMiB } = model.phone
          const [dx, dy, anchor] = names[model.id] ?? [22, 5, 'start']
          const at = [x(inferMs), y(realPhotosRight(model))] as const
          const half = only === model ? 15 : 11
          const tip = [
            model.name,
            `${realPhotosRight(model).toFixed(0)} % of the real photos right`,
            `${inferMs.toFixed(0)} ms, ${perSecond.toFixed(1)} detections a second`,
            `${memoryMiB.toFixed(0)} MiB, the whole app`,
          ]
          return (
            <a key={model.id} href={`/benchmarks/${model.id}`} data-tip={tip.join('\n')}>
              <circle cx={at[0]} cy={at[1]} r="30" fill="transparent" />
              <rect
                x={at[0] - half}
                y={at[1] - half}
                width={half * 2}
                height={half * 2}
                fill={colorOf(model, only)}
                stroke="var(--page)"
                strokeWidth="3"
              />
              <text className="name" x={at[0] + dx} y={at[1] + dy} textAnchor={anchor}>
                {model.name}
              </text>
            </a>
          )
        })}
      </svg>
    </div>
  )
}

/** Names at the end of their lines, moved just enough to have `GAP` between them. */
const GAP = 21
function spread(ends: { model: Model; y: number }[], lowest: number) {
  const sorted = ends.toSorted((a, b) => a.y - b.y)
  for (const [i, end] of sorted.entries()) {
    if (i > 0) end.y = Math.max(end.y, sorted[i - 1]!.y + GAP)
  }
  let limit = lowest
  for (const end of sorted.toReversed()) {
    end.y = Math.min(end.y, limit)
    limit = end.y - GAP
  }
  return sorted
}
/** Pages found by how much of the picture they cover. */
export function FoundBySize({ tilt, only }: { tilt: (typeof TILTS)[number]; only?: Model }) {
  const [width, height, left, right, bottom] = [1000, 440, 50, 140, 46]
  const x = (size: number) => left + ((size - 0.2) / 0.6) * (width - left - right)
  const y = (share: number) => height - bottom - (share / 100) * (height - bottom - 16)
  const pointsOf = (model: Model) =>
    SIZES.map((size, i) => [x(size), y(percent(model.sizes[tilt][i]!))] as const)
  // The one in color goes last, over the others.
  const inOrder = only ? [...MODELS.filter((model) => model !== only), only] : MODELS
  const named = spread(
    (only ? [only] : MODELS).map((model) => ({ model, y: pointsOf(model).at(-1)![1] })),
    height - bottom + 4,
  )
  const end = x(SIZES.at(-1)!)
  return (
    <div className="chart-box">
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Percent of the pages found, by how much of the picture they cover"
      >
        {[0, 25, 50, 75, 100].map((share) => (
          <g key={share}>
            <line className="grid" x1={left} x2={width - right} y1={y(share)} y2={y(share)} />
            <text x={left - 10} y={y(share) + 5} textAnchor="end">
              {share}
              {share === 100 && ' %'}
            </text>
          </g>
        ))}
        {SIZES.map((size) => (
          <text key={size} x={x(size)} y={height - 14} textAnchor="middle">
            {Math.round(size * 100)}
            {size === SIZES.at(-1) && ' % of the picture'}
          </text>
        ))}
        {inOrder.map((model) => {
          const isMain = !only || only === model
          return (
            <g key={model.id} stroke={colorOf(model, only)}>
              <polyline
                points={path(pointsOf(model))}
                fill="none"
                strokeWidth={!only ? 3 : isMain ? 4 : 2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {isMain &&
                pointsOf(model).map(([cx, cy]) => (
                  <rect
                    key={cx}
                    x={cx - 6}
                    y={cy - 6}
                    width="12"
                    height="12"
                    fill={colorOf(model, only)}
                    stroke="var(--page)"
                    strokeWidth="2"
                  />
                ))}
            </g>
          )
        })}
        {named.map(({ model, y: at }) => (
          <g key={model.id}>
            <line
              x1={end + 9}
              y1={pointsOf(model).at(-1)![1]}
              x2={end + 21}
              y2={at}
              stroke={colorOf(model, only)}
              strokeWidth="2"
            />
            <text className="name" x={end + 27} y={at + 5}>
              {model.name}
            </text>
          </g>
        ))}
        {SIZES.map((size, i) => {
          const best = MODELS.toSorted(
            (a, b) => percent(b.sizes[tilt][i]!) - percent(a.sizes[tilt][i]!),
          )
          const lines = best.map(({ name, sizes }) => `${name}: ${sizes[tilt][i]!.join(' of ')}`)
          const title = `Page over ${Math.round(size * 100)} % of the picture`
          return (
            <rect
              key={size}
              x={x(size) - 50}
              y="0"
              width="100"
              height={height - bottom}
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={[title, ...lines].join(', ')}
              data-tip={[title, ...lines].join('\n')}
            />
          )
        })}
      </svg>
    </div>
  )
}

const MEBIBYTES_PER_SQUARE = 5
/** The memory of the app in 30 minutes, as a field of squares. `every` joins that many samples in one column. */
function MemoryField({ every }: { every: number }) {
  const columns = Array.from({ length: Math.floor(SOAK.memory.length / every) }, (_, i) => {
    const samples = SOAK.memory.slice(i * every, (i + 1) * every)
    return samples.reduce((sum, { mebibytes }) => sum + mebibytes, 0) / samples.length
  })
  const rows = Math.ceil(SOAK.most / MEBIBYTES_PER_SQUARE) + 1
  const id = `memory-${every}`
  return (
    <svg viewBox={`0 0 ${columns.length} ${rows}`} aria-hidden="true">
      <defs>
        <pattern id={`${id}-dot`} width="1" height="1" patternUnits="userSpaceOnUse">
          <rect width="0.76" height="0.76" fill="#fff" />
        </pattern>
        <mask id={id}>
          <rect width={columns.length} height={rows} fill={`url(#${id}-dot)`} />
        </mask>
      </defs>
      <path
        mask={`url(#${id})`}
        fill="var(--m0)"
        d={columns
          .map((mebibytes, i) => {
            const count = Math.round(mebibytes / MEBIBYTES_PER_SQUARE)
            return `M${i} ${rows - count}h1v${count}h-1z`
          })
          .join('')}
      />
      {Array.from({ length: SOAK.minutes }, (_, minute) => {
        const samples = SOAK.memory.filter((sample) => Math.floor(sample.minute) === minute)
        const mean = samples.reduce((sum, { mebibytes }) => sum + mebibytes, 0) / samples.length
        return (
          <rect
            key={minute}
            x={(minute / SOAK.minutes) * columns.length}
            width={columns.length / SOAK.minutes}
            height={rows}
            fill="transparent"
            data-tip={`Minute ${minute + 1}\n${mean.toFixed(0)} MiB`}
          />
        )
      })}
    </svg>
  )
}
const Minutes = () => (
  <div className="scale">
    {[0, 5, 10, 15, 20, 25, 30].map((minute) => (
      <span key={minute} style={{ left: `${(minute / SOAK.minutes) * 100}%` }}>
        {minute}
        {minute === SOAK.minutes && ' min'}
      </span>
    ))}
  </div>
)
export function Memory() {
  return (
    <div
      className="memory"
      role="img"
      aria-label={`Memory of the app in ${SOAK.minutes} minutes: ${SOAK.most.toFixed(0)} MiB at most`}
    >
      {/* On a phone one column joins four samples: with one for each, the squares would be a pixel wide. */}
      {[1, 4].map((every) => (
        <div key={every} data-every={every}>
          <MemoryField every={every} />
          <Minutes />
          <p className="note">
            Memory of the whole app. One square is {MEBIBYTES_PER_SQUARE} MiB, and each column is{' '}
            {SOAK.everySeconds * every} seconds.
          </p>
        </div>
      ))}
    </div>
  )
}

/** Each capture on a line of time, before and now. */
export function Waits() {
  const seconds = 7
  return (
    <div className="waits">
      {Object.entries({ Before: CAPTURE.waits.before, Now: CAPTURE.waits.now }).map(
        ([name, { medianMs, eachMs }]) => (
          <div key={name} className="wait">
            <b>{name}</b>
            <div className="track">
              {eachMs.map((wait, i) => (
                // Two captures can take the same time.
                <i key={i} style={{ left: `${(wait / 1000 / seconds) * 100}%` }} />
              ))}
            </div>
            <span className="value">{(medianMs / 1000).toFixed(1)} s</span>
          </div>
        ),
      )}
      <div className="wait" aria-hidden="true">
        <b />
        <div className="scale">
          {Array.from({ length: seconds + 1 }, (_, second) => (
            <span key={second} style={{ left: `${(second / seconds) * 100}%` }}>
              {second}
              {second === seconds && ' s'}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** One line for each thing, with a square for each `unit` of its milliseconds. */
export function SquareList({
  items,
  unit,
  columns,
}: {
  items: readonly { name: string; ms: number; digits?: number; tip?: string }[]
  unit: number
  columns: number
}) {
  return (
    <div>
      {items.map(({ name, ms, digits = 0, tip }) => (
        <div key={name} className="strip small" data-tip={tip}>
          <b>{name}</b>
          <Squares
            runs={[{ count: Math.round(ms / unit), color: 'var(--m0)' }]}
            rows={1}
            columns={columns}
          />
          <span className="value">{ms.toFixed(digits)} ms</span>
        </div>
      ))}
    </div>
  )
}
