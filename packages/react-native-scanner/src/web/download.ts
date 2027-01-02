// The downloads of the web detector: the model, the WebAssembly files and the worker's script, 20 to 40 MB
// on the first visit (about 10 compressed).

import type { LoadedFile } from '../diagnostics'
import { messageOf, ScannerError } from '../errors'

/**
 * How the latest download of `url` in this thread went, as the browser noted it; null when it did not. Ask once the
 * body has been read.
 */
export function downloaded(file: LoadedFile['file'], url: string): LoadedFile | null {
  const entries = performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[]
  const entry = entries.at(-1)
  if (!entry) return null
  // A server of another origin that does not allow it (`Timing-Allow-Origin`): every size is 0.
  const told = entry.encodedBodySize > 0
  return { file, ms: Math.round(entry.duration), networkBytes: told ? entry.transferSize : null }
}

/** The error of a request without an answer, or whose file stopped half way. */
export const connectionLost = (url: string, e: unknown): ScannerError =>
  new ScannerError('download-failed', `cannot fetch ${url}: ${messageOf(e)}`, e)

/**
 * Fetches `url` as the page would. Without a connection, the copy the browser keeps from an earlier visit
 * counts, however old: an app that opens offline then has its scanner too, as on iOS and Android.
 *
 * A plain `fetch` fails there once the copy is stale, which it is at once, or after some hours, when the
 * server sends no `Cache-Control`. The browser's own cache, not a Cache Storage read here: for a file
 * from there Chrome does not keep the compiled code (https://github.com/sivefunc/react-native-scanner/pull/56).
 *
 * @param init The request's `signal` and `priority`; its `cache` is this function's.
 * @throws (rejects) ScannerError when the file cannot be had or the server refuses it, or when the signal aborts. Also for
 *         a web page in its place, which a server for single-page apps answers to any address it does not
 *         know, with status 200.
 */
export async function download(
  url: string,
  init: { readonly signal?: AbortSignal; readonly priority?: 'low' } = {},
): Promise<Response> {
  const response = await fetch(url, init).catch((e) => {
    if (init.signal?.aborted) throw e
    return fetch(url, { ...init, cache: 'force-cache' }).catch((again) => {
      throw init.signal?.aborted ? again : connectionLost(url, e)
    })
  })
  if (!response.ok) {
    throw new ScannerError('download-refused', `cannot fetch ${url}: HTTP ${response.status}`)
  }
  if (response.headers.get('content-type')?.startsWith('text/html')) {
    throw new ScannerError(
      'download-not-a-file',
      `cannot fetch ${url}: the server answered with a web page`,
    )
  }
  return response
}

/** The bytes of `url`. @throws as `download`, also when the connection is lost half way. */
export async function downloadBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await download(url, { signal })
  return response.arrayBuffer().catch((e) => {
    throw signal.aborted ? e : connectionLost(url, e)
  })
}
