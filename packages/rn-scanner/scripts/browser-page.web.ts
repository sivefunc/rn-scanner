// The page that check-browser.ts opens: the web detector as an app uses it, from its build, on the photos
// of `fixtures/`. It posts what it found to `/report`.

import { loadDetector } from '../src/detector.web'
import { parseManifest } from '../src/manifest'
import type { FrameResult } from '../src/types'
import type { Report } from './browser-report'

async function image(url: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

const query = new URLSearchParams(globalThis.location.search)

async function run(): Promise<Report> {
  // The large files come from a server of their own, which the check can stop.
  const file = (name: string) => `${query.get('files')}/${name}`
  const manifest = parseManifest(await (await fetch('/manifest.json')).json())
  const detector = await loadDetector(manifest, file('model.onnx'), {
    web: {
      coreWasm: file('core.wasm'),
      ortWasm: file('ort.wasm'),
      ortWasmCpu: file('ort-cpu.wasm'),
    },
  })
  const photo = await image('/notebook-on-desk.jpg')
  const still = await detector.detectImage(photo)
  const empty = await detector.detectImage(await image('/table-no-document.jpg'))
  // As a camera frame, which a browser without `VideoFrame` gives as a bitmap.
  const bitmap = await createImageBitmap(photo)
  const frame = await new Promise<FrameResult>((resolve, reject) => {
    detector.setOnResult(resolve)
    if (!detector.enqueue(bitmap)) reject(new Error('the detector took no camera frame'))
  })
  // A detection that fails gives a result without corners, as a photo without a page does.
  for (const { error } of [still, empty, frame]) if (error) throw new Error(error)
  if (!still.quad) throw new Error('no page found')
  const { width, height, buffer } = await detector.warpImage(photo, still.quad, 'color')
  return {
    backend: detector.backend,
    still: still.quad,
    frame: frame.quad,
    empty: empty.quad,
    page: { width, height, bytes: buffer.byteLength },
  }
}

const report: Report = await run().catch((e) => ({ error: String(e) }))
await fetch(`/report?visit=${query.get('visit')}`, { method: 'POST', body: JSON.stringify(report) })
