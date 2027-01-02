// The figures that need something from the build: code with its colors, or the benchmark results.
import { Code } from '@/components/Code'
import { MODELS, realPhotosRight } from '@/lib/benchmarks'
import { ModelTable } from './ModelTable'
import { type StepInfo, StepsPlayer } from './Steps'

// The code is shortened from the library's: `useDocumentDetector.ts`, `HybridDocumentDetector.cpp`, the default
// model's `manifest.json` and `decode.cpp`. The times are those of tools/benchmark/README.md, "Where the time goes".
const STEPS: readonly (Omit<StepInfo, 'code'> & { lang: string; code: string })[] = [
  {
    name: 'Frame',
    ms: '1.4',
    says: 'A worklet hands the frame to C++ and lets it go. No pixel ever reaches JavaScript.',
    lang: 'ts',
    code: `// The worklet makes one native call, nothing else.
const onFrame = useCallback((frame: Frame) => {
  'worklet'
  try {
    detector.enqueue(frame)
  } finally {
    frame.dispose()
  }
}, [detector])`,
  },
  {
    name: 'Preprocess',
    ms: '3.7',
    says: 'It shrinks to 256 by 256. Crop, rotation and color order happen in the same pass.',
    lang: 'cpp',
    code: `// Crop, rotate, resize and YUV to BGR in one pass,
// straight into the model's input.
const InputTransform toImage = preprocess(
    in.image, in.rotation,
    model.cropToVisibleRegion ? in.bounds : kWholeImage,
    model.input, model.session->input());`,
  },
  {
    name: 'Model',
    ms: '107',
    says: 'One heatmap per corner comes out. This is what the default model really answered for this photo.',
    lang: 'json',
    code: `{
  "id": "docaligner-fastvit-t8",
  "input": { "width": 256, "height": 256, "channels": "BGR" },
  "output": { "kind": "heatmap", "shape": [4, 128, 128] },
  "decoder": { "threshold": 0.15 }
}`,
  },
  {
    name: 'Decode',
    ms: '0.12',
    says: 'The top of each spot, refined with its eight neighbors, is a corner.',
    lang: 'cpp',
    code: `// The peak of each heatmap, refined by the
// weighted centroid of its 3x3 neighborhood.
const float cx = sum > 0.f ? sx / sum : bestX;
const float cy = sum > 0.f ? sy / sum : bestY;

det.quad.p[c] = {(cx + 0.5f) / w, (cy + 0.5f) / h};
det.peaks[c] = best;`,
  },
  {
    name: 'Page',
    ms: '950',
    says: 'A whole capture: it takes a photo, finds the page again and straightens it. Most of that time is the camera.',
    lang: 'ts',
    code: `const page = await capturePage(photoOutput, detector)

page.croppedUri // the straightened page, JPEG
page.originalUri // the whole photo, JPEG
page.quad // its four corners in the photo`,
  },
]

export const Steps = () => (
  <StepsPlayer
    steps={STEPS.map(({ lang, code, ...step }) => ({
      ...step,
      code: <Code lang={lang}>{code}</Code>,
    }))}
  />
)

export const Models = () => (
  <ModelTable
    models={MODELS.map((model) => ({
      id: model.id,
      name: model.name,
      right: realPhotosRight(model),
      ms: model.phone?.inferMs ?? null,
      megabytes: model.megabytes,
      code: (
        <Code lang="ts">{`import manifest from '@sivefunc/react-native-scanner/models/${model.id}'`}</Code>
      ),
    }))}
  />
)
