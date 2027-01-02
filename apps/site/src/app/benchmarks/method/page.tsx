import type { Metadata } from 'next'
import { BenchmarksPage } from '@/benchmarks/Page'
import { Code } from '@/components/Code'
import { MODELS } from '@/lib/benchmarks'

const description = 'With public pictures, and a script you can run.'
export const metadata: Metadata = {
  title: 'How the benchmarks are measured',
  description,
  alternates: { canonical: '/benchmarks/method' },
}

/** Models that were not run on the phone, with how they compare on a Mac. */
const notOnPhone = MODELS.filter(({ phone }) => !phone).map(
  ({ name, timesDefaultOnMac }) =>
    `${name} was not measured on the phone. On a Mac it takes ${timesDefaultOnMac.toFixed(1)} times as long as the default.`,
)
const LIMITS = [
  'No iPhone has been measured yet.',
  'The phone is one: a Galaxy A07 with Android 16. Yours will be different.',
  'Most of these models learned from some of these sets, as their authors say. The 350 real photos are in none of their lists.',
  ...notOnPhone,
  'Right means the page overlaps the true one by at least 0.9 of 1, once the perspective is removed.',
]
const PICTURES = [
  {
    name: 'RWMD-Extended',
    url: 'https://github.com/mira-ai-lab/rdlnet',
    count: 350,
    what: 'Real phone photos of eleven kinds of documents, its test part',
    license: 'Creative Commons Attribution',
  },
  {
    name: 'MIDV-2020',
    url: 'https://zenodo.org/records/18786808',
    count: 100,
    what: 'Photos of invented identity cards and passports',
    license: 'CC BY-SA 2.5',
  },
  {
    name: 'SmartDoc 2015, challenge 1',
    url: 'https://zenodo.org/records/1230218',
    count: 100,
    what: 'Video frames of 30 printed A4 pages on five backgrounds',
    license: 'CC BY 4.0',
  },
  {
    name: 'SmartDoc 2015, challenge 2',
    url: 'https://zenodo.org/records/2572929',
    count: 100,
    what: 'Photos of 50 printed pages whose exact text is known',
    license: 'CC BY 4.0',
  },
  {
    name: 'Open Images V7',
    url: 'https://storage.googleapis.com/openimages/web/index.html',
    count: 100,
    what: 'Tables, floors and rooms with no document',
    license: 'CC BY 2.0',
  },
  {
    name: 'Synthetic',
    url: 'https://github.com/sivefunc/rn-scanner/tree/main/tools/benchmark',
    count: 250,
    what: 'Scenes drawn by a program of this repository, 50 of them with no page',
    license: 'MIT',
  },
]

export default function Method() {
  return (
    <BenchmarksPage
      here="/benchmarks/method"
      title="How it is measured"
      description={description}
      photos={['typewriter', 'clipboard', 'letter']}
      hues={MODELS.map(({ hue }) => hue)}
      sections={[
        {
          id: 'limits',
          title: 'What these numbers do not say',
          body: (
            <ul className="limits">
              {LIMITS.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          ),
        },
        {
          id: 'run',
          title: 'Run it yourself',
          says: 'It downloads only the pictures it needs, checks each one by its sha256, and writes the same files these pages read.',
          body: (
            <Code lang="sh">{`git clone https://github.com/sivefunc/rn-scanner
bun install && bun run wasm:build

# one model, or all of them
bun run bench --provider packages/models/docaligner-fastvit-t8
bun run bench

# every picture of every set
bun run bench --full`}</Code>
          ),
        },
        {
          id: 'pictures',
          title: 'The pictures',
          body: (
            <div className="table-box">
              <table>
                <thead>
                  <tr>
                    <th>Set</th>
                    <th>Pictures</th>
                    <th>What they are</th>
                    <th>License</th>
                  </tr>
                </thead>
                <tbody>
                  {PICTURES.map(({ name, url, count, what, license }) => (
                    <tr key={name}>
                      <td>
                        <a href={url}>{name}</a>
                      </td>
                      <td>{count}</td>
                      <td>{what}</td>
                      <td>{license}</td>
                    </tr>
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
