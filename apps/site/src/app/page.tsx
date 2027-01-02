import Link from 'next/link'
import { USE } from '@/benchmarks/words'
import { Code } from '@/components/Code'
import { Hero } from '@/home/Hero'
import { PhotoTile, PipelineTile, Word } from '@/home/tiles'
import {
  CAPTURE,
  defaultModel,
  intervalOf,
  MODELS,
  percent,
  ranked,
  REAL_PHOTOS,
  scoreOf,
} from '@/lib/benchmarks'
import { metadataOf } from '@/lib/pages'
import { SITE } from '@/lib/source'
import type { Photo, Point } from '@/photos/catalog'

const TITLE = 'Document scanner for React Native'
const DESCRIPTION =
  'Open-source document scanner for React Native: it finds the page in the camera, captures it when it is sharp and still, and gives it back straight. iPhone, Android and web, on the device, with a C++ core.'
export const metadata = {
  ...metadataOf('/', TITLE, DESCRIPTION),
  title: { absolute: `${TITLE} · react-native-scanner` },
}
/** What the library is, for search engines. https://schema.org/SoftwareSourceCode */
const ABOUT = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareSourceCode',
  name: 'react-native-scanner',
  description: DESCRIPTION,
  url: SITE,
  codeRepository: 'https://github.com/sivefunc/react-native-scanner',
  license: 'https://opensource.org/license/mit',
  programmingLanguage: ['TypeScript', 'C++'],
  runtimePlatform: ['React Native', 'iOS', 'Android', 'Web'],
}

const VIEW = `import { useAssets } from 'expo-asset'
import { DocumentScannerView } from '@sivefunc/react-native-scanner'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

const MODEL = require('./assets/models/docaligner-fastvit-t8.onnx')

export function Scan({ onPage }) {
  const [assets] = useAssets(MODEL)
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={manifest}
      modelPath={assets?.[0]?.localUri}
      onCapture={onPage}
    />
  )
}`
const HOOKS = `const { detector, frameOutput, result } =
  useDocumentDetector({ manifest, modelPath })

const { state } = useDocumentScanner(detector, {
  view: { ...view, mode: 'cover' },
  onCapture: () => capturePage(photoOutput, detector),
})

return (
  <>
    <Camera device="back" isActive
      outputs={[frameOutput, photoOutput]} />
    <MyOutline quad={state.viewQuad} />
    <MyHint text={HINTS[state.guidance]} />
  </>
)`

/** Milliseconds as the page says them: more digits for the short ones. */
const time = (ms: number) => `${ms.toFixed(ms < 1 ? 2 : ms < 10 ? 1 : 0)} ms`
const steps = defaultModel.steps!
const PIPELINE = [
  { name: 'Frame', time: time(steps.copyMs) },
  { name: 'Preprocess', time: time(steps.preprocessMs) },
  { name: 'Model', time: time(steps.inferMs) },
  { name: 'Decode', time: time(steps.decodeMs) },
  { name: 'Page', time: `${time(CAPTURE.totalMs)} for a whole capture` },
]
const pictures = Object.values(defaultModel.sets).reduce((sum, set) => sum + set.pictures, 0)
/** A photo for each model, and the point of it that stays in the middle. */
const PHOTOS: readonly [Photo, Point][] = [
  ['typewriter', [0.52, 0.5]],
  ['notebooks', [0.4, 0.5]],
  ['notebook', [0.35, 0.5]],
  ['drawing', [0.4, 0.5]],
  ['sticky-notes', [0.55, 0.5]],
]
/** The chart's axis ends here, in percent. */
const MOST = 60

export default function Home() {
  return (
    <div className="home">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ABOUT) }}
      />
      <Hero />
      <main id="how" className="mosaic">
        <PipelineTile steps={PIPELINE} />
        <article className="tile tile-time" data-hue="orange">
          <strong>{steps.totalMs.toFixed(0)} ms</strong>
          <p>from the camera frame to the four corners, on a budget Android phone.</p>
        </article>
        <article className="tile tile-view" data-hue="violet">
          <h2>One component</h2>
          <Code lang="tsx">{VIEW}</Code>
        </article>
        <article className="tile tile-hooks" data-hue="violet">
          <h2>Or two hooks, and your own screen</h2>
          <Code lang="tsx">{HOOKS}</Code>
        </article>
        <article className="tile tile-core" data-hue="pink">
          <Word text="C++20" />
          <p>One core, written once, with nothing but the standard library.</p>
        </article>
        <PhotoTile photo="files" hue="blue" className="tile-pictures">
          <strong>{pictures.toLocaleString('en')} public pictures</strong>
        </PhotoTile>
        <article className="tile tile-chart" data-hue="blue">
          <p>
            The hardest set, {scoreOf(defaultModel, REAL_PHOTOS)[1]} real phone photos: how often
            each model put the page within 0.9 overlap of the true one, and the 95 % interval.
          </p>
          <div>
            {ranked(REAL_PHOTOS).map((model) => {
              const score = scoreOf(model, REAL_PHOTOS)
              const [low, high] = intervalOf(score)
              return (
                <Link key={model.id} href={`/benchmarks/${model.id}`}>
                  <b>{model.name}</b>
                  <span className="range" aria-hidden="true">
                    <u
                      style={{
                        left: `${(low / MOST) * 100}%`,
                        width: `${((high - low) / MOST) * 100}%`,
                      }}
                    />
                    <i style={{ left: `${(percent(score) / MOST) * 100}%` }} />
                  </span>
                  <strong>{percent(score).toFixed(0)} %</strong>
                  <small>
                    {low.toFixed(0)} to {high.toFixed(0)}
                  </small>
                </Link>
              )
            })}
          </div>
          <Link href="/benchmarks">All the benchmarks</Link>
        </article>
        <div id="models" className="tile-models">
          {MODELS.map((model, i) => {
            const [photo, at] = PHOTOS[i]!
            return (
              <Link key={model.id} href={`/benchmarks/${model.id}`}>
                <PhotoTile photo={photo} at={at} hue={model.hue}>
                  <h2>{model.name}</h2>
                  <p>{USE[model.id].short}</p>
                  <p>
                    <strong>{model.megabytes.toFixed(model.megabytes < 10 ? 1 : 0)}</strong> MB
                  </p>
                </PhotoTile>
              </Link>
            )
          })}
        </div>
        <article className="tile tile-iphone">
          <h2>iPhone</h2>
          <p>Nitro module. ONNX Runtime on the CPU, or CoreML if you turn it on.</p>
        </article>
        <article className="tile tile-android" data-hue="green">
          <h2>Android</h2>
          <p>The same Nitro module, on a thread of its own. The camera never waits.</p>
        </article>
        <article className="tile tile-web" data-hue="pink">
          <h2>Web</h2>
          <p>The same core as WebAssembly, in a worker, with WebGPU when there is one.</p>
        </article>
        <PhotoTile photo="clipboard" hue="green" className="tile-end" at={[0.49, 0.42]} reach={0.4}>
          <div>
            <h2>Nothing to pay</h2>
            <p>MIT license. No key, and no server.</p>
            <div className="actions">
              <Link href="/docs" className="button">
                Read the docs
              </Link>
              <a
                href="https://github.com/sivefunc/react-native-scanner"
                className="button line-button"
              >
                See the code
              </a>
            </div>
            <footer>
              <Link href="/docs">Docs</Link>
              <Link href="/benchmarks">Benchmarks</Link>
              <Link href="/docs/changelog">Changelog</Link>
              <a href="/llms.txt">llms.txt</a>
              <a href="/llms-full.txt">llms-full.txt</a>
            </footer>
          </div>
        </PhotoTile>
      </main>
    </div>
  )
}
