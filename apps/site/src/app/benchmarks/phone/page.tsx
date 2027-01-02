import type { Metadata } from 'next'
import Link from 'next/link'
import { Memory, SquareList, Waits } from '@/benchmarks/charts'
import { BenchmarksPage } from '@/benchmarks/Page'
import { Squares } from '@/benchmarks/Squares'
import { CAPTURE, INSIDE, MODELS, SOAK, type Step, STEPS } from '@/lib/benchmarks'

const description =
  'A Galaxy A07, a budget phone with Android 16. Here every square is a real measure: one millisecond, or 5 MiB.'
export const metadata: Metadata = {
  title: 'Benchmarks on the phone',
  description,
  alternates: { canonical: '/benchmarks/phone' },
}

const ROWS = 3
const timed = MODELS.flatMap(({ steps, ...model }) => (steps ? [{ ...model, steps }] : [])).sort(
  (a, b) => a.steps.totalMs - b.steps.totalMs,
)
const columns = Math.ceil(Math.max(...timed.map(({ steps }) => steps.totalMs)) / ROWS)
/** What a frame needs besides the model, in milliseconds. */
const around = Math.round(
  timed.reduce((sum, { steps }) => sum + steps.totalMs - steps.inferMs, 0) / timed.length,
)
/** The models whose two runs gave times too far apart to be the same. */
const twice = timed.filter(({ steps, phone }) => phone && steps.inferMs > phone.inferMs * 1.5)
const untimed = MODELS.filter(({ steps }) => !steps).map(({ name }) => name)

function CameraFrames() {
  return timed.map(({ id, name, color, steps }) => {
    const entries = Object.entries(STEPS) as [Step, string][]
    const tip = entries.map(([step, what]) => {
      const taken = steps[step]
      return `${what}: ${taken.toFixed(taken < 1 ? 2 : 1)} ms`
    })
    return (
      <Link
        key={id}
        href={`/benchmarks/${id}`}
        className="strip"
        data-tip={[name, ...tip].join('\n')}
      >
        <b>{name}</b>
        <Squares
          runs={entries.map(([step]) => ({
            count: Math.round(steps[step]),
            color: step === 'inferMs' ? color : 'var(--ink)',
          }))}
          rows={ROWS}
          columns={columns}
        />
        <span className="value">
          {steps.totalMs.toFixed(0)}
          <small> ms</small>
        </span>
      </Link>
    )
  })
}

export default function Phone() {
  return (
    <BenchmarksPage
      here="/benchmarks/phone"
      title="On the phone"
      description={description}
      photos={['punch-card', 'notebook', 'drawing']}
      hues={MODELS.map(({ hue }) => hue)}
      sections={[
        {
          id: 'frame',
          title: 'One camera frame',
          says: `One square is one millisecond, from the picture to the four corners. In color, the model. The rest, about ${around} ms, is everything around it.`,
          body: (
            <>
              <CameraFrames />
              <p className="note">
                Median of each step with one printed page in view, 30 December 2026. Steps under
                half a millisecond have no square.{' '}
                {twice.map(
                  ({ name, steps, phone }) =>
                    `Another run, earlier in December, gave ${phone!.inferMs.toFixed(0)} ms for the model of ${name}, and this one ${steps.inferMs.toFixed(0)}. `,
                )}
                {untimed.join(', ')} was not measured on the phone.
              </p>
            </>
          ),
        },
        {
          id: 'inside',
          title: 'Inside the default model',
          says: `The network in order, from the picture to the four heatmaps. Median of ${INSIDE.runs} runs of the model alone: ${INSIDE.totalMs.toFixed(0)} ms, one square each.`,
          body: (
            <SquareList
              unit={1}
              columns={40}
              items={INSIDE.parts.map(({ name, ms, operations }) => ({
                name,
                ms,
                digits: 1,
                tip: `${name}: ${ms.toFixed(1)} ms, ${operations} operations`,
              }))}
            />
          ),
        },
        {
          id: 'memory',
          title: `${SOAK.minutes} minutes without stopping`,
          says: `The live camera with the default model and a page in view. ${SOAK.passed ? 'No crashes' : 'It crashed'}, ${SOAK.most.toFixed(0)} MiB at most, and ${SOAK.rise.toFixed(0)} MiB more at the end than after two minutes.`,
          body: <Memory />,
        },
        {
          id: 'capture',
          title: 'A whole capture',
          says: `Here one square is ten milliseconds. ${CAPTURE.count} captures, median of each step: ${CAPTURE.totalMs.toFixed(0)} ms in all, because the whole photo is saved at the same time.`,
          body: <SquareList unit={10} columns={53} items={CAPTURE.steps} />,
        },
        {
          id: 'wait',
          title: 'From holding still to having the page',
          says: 'Each square is one capture. The focus and the wait now run at the same time.',
          body: <Waits />,
        },
      ]}
    />
  )
}
