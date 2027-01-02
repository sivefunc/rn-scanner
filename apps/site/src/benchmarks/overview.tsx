// The parts of the general view: the table to choose a model, and how many pictures each one got right.
import Link from 'next/link'
import {
  FALSE_ALARMS,
  intervalOf,
  type Model,
  MODELS,
  percent,
  type PictureSet,
  placesOf,
  ranked,
  REAL_PHOTOS,
  scoreOf,
} from '@/lib/benchmarks'
import { Squares } from './Squares'
import { scoreTip, tiesIn, USE } from './words'

/** One measure of a model: its value, and a bar that is full at `most`. */
function Measure({
  label,
  value,
  unit,
  share,
  isBest,
}: {
  label: string
  value: string
  unit?: string
  share?: number
  isBest?: boolean
}) {
  return (
    <span className="chooser-measure" data-best={isBest}>
      <small>{label}</small>
      <b>
        {value}
        {unit && <em> {unit}</em>}
      </b>
      {share !== undefined && (
        <i>
          <u style={{ width: `${Math.max(1.5, share * 100)}%` }} />
        </i>
      )}
    </span>
  )
}

const fastest = Math.min(...MODELS.flatMap(({ phone }) => phone?.inferMs ?? []))
const lightest = Math.min(...MODELS.map(({ megabytes }) => megabytes))
const isFirst = (model: Model, set: PictureSet) => placesOf(model, set)[0] === 1

/** Every model in a row, which opens its page. In bold, the best of each column, with its ties. */
export function Chooser() {
  return (
    <>
      <div className="chooser">
        {MODELS.map((model) => {
          const { id, name, color, megabytes, phone } = model
          const alarms = scoreOf(model, FALSE_ALARMS)
          const right = percent(scoreOf(model, REAL_PHOTOS))
          return (
            <Link key={id} href={`/benchmarks/${id}`} style={{ '--mark': color } as object}>
              <span className="chooser-name">
                <b>{name}</b>
                <small>{USE[id].short}</small>
              </span>
              <Measure
                label="Real photos right"
                value={right.toFixed(0)}
                unit="%"
                share={right / 100}
                isBest={isFirst(model, REAL_PHOTOS)}
              />
              {phone ? (
                <Measure
                  label="One detection"
                  value={phone.inferMs.toFixed(0)}
                  unit="ms"
                  share={phone.inferMs / 130}
                  isBest={phone.inferMs === fastest}
                />
              ) : (
                <Measure label="One detection" value="not measured" />
              )}
              <Measure
                label="The file"
                value={megabytes.toFixed(1)}
                unit="MB"
                share={megabytes / 90}
                isBest={megabytes === lightest}
              />
              <Measure
                label="False alarms"
                value={`${alarms[0]}`}
                unit={`of ${alarms[1]}`}
                share={alarms[0] / alarms[1]}
                isBest={isFirst(model, FALSE_ALARMS)}
              />
            </Link>
          )
        })}
      </div>
      <p className="note">
        In bold, the best of each column with its ties: results whose 95 % confidence intervals
        overlap. The time is on a Galaxy A07, a budget Android phone.
      </p>
    </>
  )
}

/** Rows of squares for a set, so that the columns fill the same width with 100, 200 and 350 pictures. */
const ROWS: Record<number, number> = { 100: 2, 200: 4, 350: 5 }

/** How many pictures of a set each model got, one square for each picture. */
export function Board({ set }: { set: PictureSet }) {
  return (
    <>
      <p className="says">
        {set.says} In color, the ones where {set.counted}.
      </p>
      {ranked(set).map((model) => {
        const score = scoreOf(model, set)
        const [low, high] = intervalOf(score)
        const rows = ROWS[score[1]] ?? 5
        return (
          <Link
            key={model.id}
            href={`/benchmarks/${model.id}`}
            className="strip"
            data-tip={scoreTip(model, set)}
          >
            <b>{model.name}</b>
            <div>
              <Squares
                runs={[{ count: score[0], color: model.color }]}
                total={score[1]}
                rows={rows}
                columns={score[1] / rows}
              />
              <i
                className="interval"
                style={{ left: `${low}%`, width: `${high - low}%`, background: model.color }}
              />
            </div>
            <span className="value">
              {percent(score).toFixed(0)}
              <small> %</small>
            </span>
          </Link>
        )
      })}
      <p className="note">
        {set.note} {tiesIn(set)} The line under each row is the 95 % confidence interval.
      </p>
    </>
  )
}
