import type { Metadata } from 'next'
import { AccuracyAgainstSpeed, FoundBySize } from '@/benchmarks/charts'
import { Board, Chooser } from '@/benchmarks/overview'
import { BenchmarksPage } from '@/benchmarks/Page'
import { Panels } from '@/benchmarks/Panels'
import { defaultModel, MODELS, SETS, TILTS } from '@/lib/benchmarks'

const description = `Five models come ready. Start with ${defaultModel.name}, and change it if another one fits your pages better.`
export const metadata: Metadata = {
  title: 'Benchmarks',
  description,
  alternates: { canonical: '/benchmarks' },
}

export default function Overview() {
  return (
    <BenchmarksPage
      here="/benchmarks"
      title="Benchmarks"
      description={description}
      photos={['letter', 'files', 'sticky-notes', 'clipboard', 'typewriter']}
      hues={MODELS.map(({ hue }) => hue)}
      // The five models fit under it without scrolling.
      largest={176}
      sections={[
        { id: 'models', title: 'The five models', isTitleHidden: true, body: <Chooser /> },
        {
          id: 'found',
          title: 'Which one finds the page',
          body: (
            <Panels label="The pictures" options={SETS.map(({ name }) => name)}>
              {SETS.map((set) => (
                <Board key={set.id} set={set} />
              ))}
            </Panels>
          ),
        },
        {
          id: 'size',
          title: 'When the page fills the picture',
          says: 'It is where they differ most. All five find nearly every page that covers a third of the picture. When it fills it, only DocQuadNet still does.',
          body: (
            <Panels label="The camera" options={['Seen from above', 'Tilted 20 degrees']}>
              {TILTS.map((tilt) => (
                <FoundBySize key={tilt} tilt={tilt} />
              ))}
            </Panels>
          ),
        },
        {
          id: 'speed',
          title: 'Accuracy against speed',
          says: 'Up and to the left is better. Press one to open it.',
          body: <AccuracyAgainstSpeed />,
        },
      ]}
    />
  )
}
