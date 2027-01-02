// The parts of a model's page. The model is in color, and the others are gray marks to compare it with.
import {
  FALSE_ALARMS,
  intervalOf,
  type Model,
  MODELS,
  percent,
  REAL_PHOTOS,
  realPhotosRight,
  scoreOf,
  SETS,
  type Step,
  STEPS,
} from '@/lib/benchmarks'
import { placeIn, placeInSet, scoreTip } from './words'

/** A mark for each model on a line, this one in color and over the others. */
function Marks({
  model,
  at,
  tip,
}: {
  model: Model
  /** From 0 to 100, or undefined for a model without that measure. */
  at: (other: Model) => number | undefined
  tip: (other: Model) => string
}) {
  return [...MODELS.filter((other) => other !== model), model].map((other) => {
    const left = at(other)
    if (left === undefined) return null
    return (
      <i
        key={other.id}
        tabIndex={0}
        role="img"
        aria-label={tip(other)}
        data-tip={tip(other)}
        data-main={other === model}
        style={{ left: `${Math.min(100, left)}%` }}
      />
    )
  })
}

interface Fact {
  name: string
  unit: string
  says: string
  digits?: number
  value: (model: Model) => number | undefined
  /** The value at the end of the line. */
  most: number
  place: (model: Model) => string
}
/** The place of a model by a value where less is better. */
const byLess =
  (value: Fact['value'], order: string): Fact['place'] =>
  (model) => {
    const values = MODELS.map(value).filter((other) => other !== undefined)
    const own = value(model)!
    return `${placeIn(1 + values.filter((other) => other < own).length, values.length)}, ${order}`
  }
const milliseconds = ({ phone }: Model) => phone?.inferMs
const megabytes = (model: Model) => model.megabytes
const FACTS: readonly Fact[] = [
  {
    name: 'Real photos right',
    unit: '%',
    says: `of ${scoreOf(MODELS[0]!, REAL_PHOTOS)[1]}, the hard set`,
    value: realPhotosRight,
    most: 50,
    place: (model) => placeInSet(model, REAL_PHOTOS),
  },
  {
    name: 'One detection',
    unit: 'ms',
    says: 'on a Galaxy A07',
    value: milliseconds,
    most: 130,
    place: byLess(milliseconds, 'fastest first'),
  },
  {
    name: 'The file',
    unit: 'MB',
    says: 'that the app carries',
    digits: 1,
    value: megabytes,
    most: 90,
    place: byLess(megabytes, 'smallest first'),
  },
  {
    name: 'False alarms',
    unit: '',
    says: `in ${scoreOf(MODELS[0]!, FALSE_ALARMS)[1]} photos with no page`,
    value: (model) => scoreOf(model, FALSE_ALARMS)[0],
    most: 65,
    place: (model) => placeInSet(model, FALSE_ALARMS),
  },
]
/** Four large numbers, and where each one falls among the models. */
export function Facts({ model }: { model: Model }) {
  return (
    <div className="facts">
      {FACTS.map(({ name, unit, says, digits = 0, value, most, place }) => {
        const own = value(model)
        return (
          <div key={name}>
            <h3>{name}</h3>
            <b>
              {own?.toFixed(digits) ?? '–'}
              {own !== undefined && <small>{unit}</small>}
            </b>
            <p>{own === undefined ? 'not measured on the phone' : says}</p>
            <div className="track">
              <Marks
                model={model}
                at={(other) => {
                  const position = value(other)
                  return position === undefined ? undefined : (position / most) * 100
                }}
                tip={(other) => `${other.name}: ${value(other)!.toFixed(digits)} ${unit}`.trim()}
              />
            </div>
            {own !== undefined && <p className="place">{place(model)}</p>}
          </div>
        )
      })}
    </div>
  )
}

/** The model in the six sets of pictures. */
export function EverySet({ model }: { model: Model }) {
  return (
    <>
      {SETS.map((set) => {
        const score = scoreOf(model, set)
        const [low, high] = intervalOf(score)
        return (
          <div key={set.id} className="set">
            <div>
              <h3>{set.name}</h3>
              <small>{set.says}</small>
            </div>
            <div className="track">
              <u style={{ left: `${low}%`, width: `${high - low}%` }} />
              <Marks
                model={model}
                at={(other) => percent(scoreOf(other, set))}
                tip={(other) => scoreTip(other, set)}
              />
            </div>
            <span className="value">
              {percent(score).toFixed(0)}
              <small> %</small>
              <em>{score.join(' of ')}</em>
            </span>
          </div>
        )
      })}
      <div className="set" aria-hidden="true">
        <div />
        <div className="scale">
          {[0, 25, 50, 75, 100].map((share) => (
            <span key={share} style={{ left: `${share}%` }}>
              {share}
              {share === 100 && ' %'}
            </span>
          ))}
        </div>
      </div>
    </>
  )
}

/** The steps of a camera frame, and how long each one takes. */
export function FrameSteps({ steps }: { steps: NonNullable<Model['steps']> }) {
  return (Object.entries(STEPS) as [Step, string][]).map(([step, name]) => {
    const taken = steps[step]
    return (
      <div key={step} className="bar">
        <b>{name}</b>
        <div>
          <i style={{ width: `${(taken / steps.totalMs) * 100}%` }} />
        </div>
        <span>{taken.toFixed(taken < 1 ? 2 : 1)} ms</span>
      </div>
    )
  })
}
