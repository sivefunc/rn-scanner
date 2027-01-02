import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { AccuracyAgainstSpeed, FoundBySize } from '@/benchmarks/charts'
import { EverySet, Facts, FrameSteps } from '@/benchmarks/model'
import { BenchmarksPage } from '@/benchmarks/Page'
import { Panels } from '@/benchmarks/Panels'
import { USE } from '@/benchmarks/words'
import { Code } from '@/components/Code'
import { type Model, MODELS, TILTS } from '@/lib/benchmarks'
import { TEXTURES } from '@/photos/catalog'

interface Props {
  params: Promise<{ model: string }>
}
async function modelOf({ params }: Props): Promise<Model> {
  const { model: id } = await params
  return MODELS.find((model) => model.id === id) ?? notFound()
}
export const generateStaticParams = () => MODELS.map(({ id }) => ({ model: id }))
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id, name } = await modelOf(props)
  return {
    title: `${name} benchmarks`,
    description: USE[id].long,
    alternates: { canonical: `/benchmarks/${id}` },
  }
}

/** Two numbers of the results, in a sentence. */
function aboutSize({ sizes, cuts }: Model): string {
  const large = sizes.upright.at(-1)!
  return `Seen from above, it finds ${large.join(' of ')} pages that cover 80 % of the picture. With 15 % of the page outside it finds ${cuts['0.15'].join(' of ')}, and with 30 %, ${cuts['0.3'].join(' of ')}.`
}
function aboutTime({ name, steps, phone, timesDefaultOnMac }: Model): string {
  if (!steps || !phone) {
    return `${name} was not measured on the phone. On a Mac it takes ${timesDefaultOnMac.toFixed(1)} times as long as the default.`
  }
  const share = (steps.inferMs / steps.totalMs) * 100
  return `One camera frame on a Galaxy A07: ${steps.totalMs.toFixed(0)} ms. The model takes ${share.toFixed(0)} % of them. Another run, on another day, gave ${phone.inferMs.toFixed(0)} ms for the model: the number at the top.`
}

export default async function ModelPage(props: Props) {
  const model = await modelOf(props)
  const { id, name, training, steps } = model
  const first = MODELS.indexOf(model) * 2
  return (
    <BenchmarksPage
      here={`/benchmarks/${id}`}
      title={name}
      description={USE[id].long}
      photos={[0, 1, 2].map((i) => TEXTURES[(first + i) % TEXTURES.length]!)}
      lead={
        <>
          <div className="use">
            <Code lang="sh">{`npx @sivefunc/react-native-scanner model ${id}`}</Code>
            <Code lang="ts">{`import manifest from '@sivefunc/react-native-scanner/models/${id}'`}</Code>
          </div>
          <Facts model={model} />
        </>
      }
      sections={[
        {
          id: 'sets',
          title: `What ${name} finds`,
          says: 'Six sets of pictures. The colored mark is this model, with its 95 % confidence interval; the gray ones are the other four.',
          body: <EverySet model={model} />,
        },
        {
          id: 'size',
          title: 'When the page fills the picture',
          says: aboutSize(model),
          body: (
            <Panels label="The camera" options={['Seen from above', 'Tilted 20 degrees']}>
              {TILTS.map((tilt) => (
                <FoundBySize key={tilt} tilt={tilt} only={model} />
              ))}
            </Panels>
          ),
        },
        {
          id: 'speed',
          title: 'Accuracy against speed',
          says: 'Up and to the left is better. Press another one to open it.',
          body: <AccuracyAgainstSpeed only={model} />,
        },
        {
          id: 'time',
          title: 'Where its milliseconds go',
          says: aboutTime(model),
          body: steps && <FrameSteps steps={steps} />,
        },
        { id: 'training', title: 'What it learned from', says: `${training}.` },
      ]}
    />
  )
}
