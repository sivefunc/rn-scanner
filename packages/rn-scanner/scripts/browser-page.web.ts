// The page that check-browser.ts opens: the web detector as an app uses it, from its build, on the photos
// of `fixtures/`. It posts what it found to `/report`.

import { loadDetector } from '../src/detector.web'
import { addDiagnosticsListener, type DiagnosticEvent } from '../src/diagnostics'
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

/** `photo` as most cameras give a frame: YCbCr 4:2:0, full range, BT.601. */
function cameraFrame(photo: HTMLImageElement): VideoFrame {
  const width = photo.naturalWidth & ~1
  const height = photo.naturalHeight & ~1
  const canvas = new OffscreenCanvas(width, height).getContext('2d')
  if (!canvas) throw new Error('no 2D canvas')
  canvas.drawImage(photo, 0, 0)
  const { data } = canvas.getImageData(0, 0, width, height)
  const size = width * height
  // Clamped arrays round; a `Uint8Array` would cut the decimals off.
  const planes = new Uint8ClampedArray((size * 3) / 2)
  for (let i = 0; i < size; i++) {
    const [r = 0, g = 0, b = 0] = data.subarray(i * 4, i * 4 + 3)
    const luma = 0.299 * r + 0.587 * g + 0.114 * b
    planes[i] = luma
    const x = i % width
    const y = (i - x) / width
    if (x % 2 === 0 && y % 2 === 0) {
      const at = size + (y / 2) * (width / 2) + x / 2
      planes[at] = 128 + (b - luma) / 1.772
      planes[at + size / 4] = 128 + (r - luma) / 1.402
    }
  }
  return new VideoFrame(planes, {
    format: 'I420',
    codedWidth: width,
    codedHeight: height,
    timestamp: 0,
    colorSpace: {
      matrix: 'smpte170m',
      primaries: 'smpte170m',
      transfer: 'smpte170m',
      fullRange: true,
    },
  })
}

/** Whether this browser gives the planes of a `cameraFrame`, and so the worker has to read them. */
async function showsPlanes(photo: HTMLImageElement): Promise<boolean> {
  if (typeof VideoFrame !== 'function') return false
  const frame = cameraFrame(photo)
  try {
    await frame.copyTo(new Uint8Array(frame.allocationSize()))
    return frame.format === 'I420' && frame.colorSpace.matrix === 'smpte170m'
  } catch {
    return false
  } finally {
    frame.close()
  }
}

async function run(): Promise<Report> {
  // The large files come from a server of their own, which the check can stop.
  const file = (name: string) => `${query.get('files')}/${name}`
  // A browser without JavaScript Promise Integration, for the library: no Chrome flag turns it off.
  if (query.has('no-jspi')) Reflect.deleteProperty(WebAssembly, 'Suspending')
  const [manifest, second] = (await (await fetch('/manifests.json')).json()).map(parseManifest)
  const events: DiagnosticEvent[] = []
  addDiagnosticsListener((event) => events.push(event))
  const detector = await loadDetector(manifest, file('model.onnx'), {
    // Two models in one ONNX Runtime; this one runs on the photo without a page.
    fallback: { manifest: second, modelPath: file('second.onnx') },
    web: {
      coreWasm: file('core.wasm'),
      ortWasm: file('ort.wasm'),
      ortWasmJspi: file('ort-jspi.wasm'),
      ortWasmCpu: file('ort-cpu.wasm'),
      worker: file('worker.js.txt'),
      workerJspi: file('worker-jspi.js.txt'),
      workerCpu: file('worker-cpu.js.txt'),
    },
  })
  const photo = await image('/notebook-on-desk.jpg')
  const still = await detector.detectImage(photo)
  const empty = await detector.detectImage(await image('/table-no-document.jpg'))
  // As a camera frame, which a browser without `VideoFrame` gives as a bitmap.
  const found = (image: VideoFrame | ImageBitmap) =>
    new Promise<FrameResult>((resolve, reject) => {
      detector.setOnResult(resolve)
      if (!detector.enqueue(image)) reject(new Error('the detector took no camera frame'))
    })
  const frame = await found(await createImageBitmap(photo))
  // `check-browser.ts` makes the worker tell. It may be heard after the result.
  const told = new Promise<boolean>((resolve) => {
    new BroadcastChannel('planes-read').onmessage = () => resolve(true)
    setTimeout(() => resolve(false), 20_000)
  })
  const planes = typeof VideoFrame === 'function' ? await found(cameraFrame(photo)) : null
  const planesRead = (await showsPlanes(photo)) ? await told : null
  // A detection that fails gives a result without corners, as a photo without a page does.
  for (const { error } of [still, empty, frame, planes ?? frame]) if (error) throw new Error(error)
  if (!still.quad) throw new Error('no page found')
  const { width, height, buffer } = await detector.warpImage(photo, still.quad, 'color')
  const loaded = events.find((event) => event.type === 'load-finished')
  return {
    told: loaded ? `${loaded.build} ${loaded.files?.map(({ file }) => file).join()}` : 'nothing',
    backend: detector.backend,
    still: still.quad,
    frame: frame.quad,
    planes: planes ? planes.quad : frame.quad,
    planesRead,
    empty: empty.quad,
    page: { width, height, bytes: buffer.byteLength },
  }
}

const report: Report = await run().catch((e) => ({ error: String(e) }))
await fetch(`/report?visit=${query.get('visit')}`, { method: 'POST', body: JSON.stringify(report) })
