import type { Metadata } from 'next'
import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'
import { BenchmarksPage } from '@/benchmarks/Page'
import {
  CUTS,
  intervalOf,
  type Model,
  MODELS,
  percent,
  type Ratio,
  scoreOf,
  SETS,
  SIZES,
  TILTS,
} from '@/lib/benchmarks'

const description =
  'The five models in one table. Every number comes from a file in the repository.'
export const metadata: Metadata = {
  title: 'Every benchmark number',
  description,
  alternates: { canonical: '/benchmarks/numbers' },
}

interface Row {
  name: string
  value: (model: Model) => ReactNode
}
interface Group {
  title: string
  says: string
  rows: readonly Row[]
}
const count = (ratio: Ratio) => (
  <>
    {percent(ratio).toFixed(0)} %<small>{ratio.join(' of ')}</small>
  </>
)
const onPhone = (value: (phone: NonNullable<Model['phone']>) => string) => (model: Model) =>
  model.phone ? value(model.phone) : <small>not measured</small>

const GROUPS: readonly Group[] = [
  {
    title: 'What it finds',
    says: 'Percent of the pictures of each set, how many, and the 95 % confidence interval',
    rows: SETS.map((set) => ({
      name: set.name,
      value: (model) => {
        const score = scoreOf(model, set)
        const [low, high] = intervalOf(score)
        return (
          <>
            {percent(score).toFixed(0)} %
            <small>
              {score.join(' of ')}, {low.toFixed(0)} to {high.toFixed(0)}
            </small>
          </>
        )
      },
    })),
  },
  {
    title: 'How exact the corners are',
    says: 'Error of the corners in the real photos, in percent of the diagonal, and overlap with the true page',
    rows: [
      {
        name: 'Half of them under',
        value: ({ sets }) => `${sets.rwmd!.cornerErrPct!.p50.toFixed(2)} %`,
      },
      {
        name: '95 of 100 under',
        value: ({ sets }) => `${sets.rwmd!.cornerErrPct!.p95.toFixed(1)} %`,
      },
      {
        name: 'Mean overlap, SmartDoc 2015',
        value: ({ smartDoc }) => (
          <>
            {smartDoc.meanJI.toFixed(4)}
            <small>{smartDoc.frames.toLocaleString('en')} frames</small>
          </>
        ),
      },
    ],
  },
  ...TILTS.map((tilt) => ({
    title: `By size of the page, ${tilt === 'upright' ? 'seen from above' : 'tilted 20 degrees'}`,
    says: 'Pages found in drawn scenes',
    rows: SIZES.map((size, i) => ({
      name: `${Math.round(size * 100)} % of the picture`,
      value: (model: Model) => count(model.sizes[tilt][i]!),
    })),
  })),
  {
    title: 'With part of the page outside',
    says: 'Pages found in drawn scenes',
    rows: CUTS.map((cut) => ({
      name: `${Number(cut) * 100} % outside`,
      value: (model) => count(model.cuts[cut]),
    })),
  },
  {
    title: 'On a Galaxy A07',
    says: 'Two minutes of live camera, December 2026',
    rows: [
      { name: 'The model', value: onPhone(({ inferMs }) => `${inferMs.toFixed(0)} ms`) },
      {
        name: 'The whole frame, 95 of 100 under',
        value: onPhone(({ totalP95Ms }) => `${totalP95Ms.toFixed(0)} ms`),
      },
      { name: 'Detections a second', value: onPhone(({ perSecond }) => perSecond.toFixed(1)) },
      {
        name: 'Memory of the whole app',
        value: onPhone(({ memoryMiB }) => `${memoryMiB.toFixed(0)} MiB`),
      },
      { name: 'The file', value: ({ megabytes }) => `${megabytes.toFixed(1)} MB` },
    ],
  },
]

export default function Numbers() {
  return (
    <BenchmarksPage
      here="/benchmarks/numbers"
      title="Every number"
      description={description}
      photos={['files', 'sticky-notes', 'punch-card']}
      hues={MODELS.map(({ hue }) => hue)}
      sections={[
        {
          id: 'table',
          title: 'The table',
          isTitleHidden: true,
          body: (
            <div className="chart-box">
              <table className="numbers">
                <thead>
                  <tr>
                    <td />
                    {MODELS.map(({ id, name, color }) => (
                      <th key={id} scope="col">
                        <Link href={`/benchmarks/${id}`} style={{ '--mark': color } as object}>
                          {name}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {GROUPS.map(({ title, says, rows }) => (
                    <Fragment key={title}>
                      <tr>
                        <th className="group" colSpan={MODELS.length + 1} scope="colgroup">
                          {title}
                          <small>{says}</small>
                        </th>
                      </tr>
                      {rows.map(({ name, value }) => (
                        <tr key={name}>
                          <th scope="row">{name}</th>
                          {MODELS.map((model) => (
                            <td key={model.id}>{value(model)}</td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
      ]}
    />
  )
}
