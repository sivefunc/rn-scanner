// The first download, before the camera opens.

import type { FallbackModel, WebFiles } from '../detectorModel'
import { connectionLost, download } from './download'
import { pickOrtBuild } from './ortBuild.web'
import { absoluteUrls } from './urls'

/** Options of `preloadDetector`: what the detector will be given. */
export interface PreloadOptions {
  /** URL of the model file. */
  readonly modelPath: string
  /** The URLs of the detector's files; in an Expo app, `webFiles` of `@sivefunc/react-native-scanner/expo`. */
  readonly web: WebFiles | undefined
  readonly fallback?: FallbackModel
  /** Stops the downloads. */
  readonly signal?: AbortSignal
}

/**
 * Downloads the files this browser will use, about 10 MB compressed the first time, so that they are in its
 * cache when the camera opens. Call it on the screen before the camera. It starts no worker and uses next to
 * no memory, and its requests have a low priority. Later visits ask the server at most whether a file changed.
 *
 * @throws (rejects) when a file cannot be had. Nothing is lost: the detector asks for it again.
 */
export async function preloadDetector(options: PreloadOptions): Promise<void> {
  const { modelPath, web, fallback, signal } = options
  if (!web) throw new Error("react-native-scanner: pass the URLs of the detector's files (web)")
  const build = await pickOrtBuild()
  const base = globalThis.location.href
  const { modelUrl, files } = absoluteUrls(modelPath, web, base)
  const urls = [modelUrl, files.coreWasm, files[build.worker], files[build.wasm]]
  if (fallback) urls.push(new URL(fallback.modelPath, base).href)
  await Promise.all(
    urls.map(async (url) => {
      const { body } = await download(url, { priority: 'low', ...(signal ? { signal } : {}) })
      // To its end, and thrown away: the browser keeps only what was downloaded whole.
      await body?.pipeTo(new WritableStream()).catch((e) => {
        throw signal?.aborted ? e : connectionLost(url, e)
      })
    }),
  )
}
