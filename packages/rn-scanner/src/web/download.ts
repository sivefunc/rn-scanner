// The downloads of the web detector: the model and the WebAssembly files, 10 to 40 MB on the first visit.

/**
 * Fetches `url` as the page would. Without a connection, the copy the browser keeps from an earlier visit
 * counts, however old: an app that opens offline then has its scanner too, as on iOS and Android.
 *
 * A plain `fetch` fails there once the copy is stale, which it is at once, or after some hours, when the
 * server sends no `Cache-Control`. The browser's own cache, not a Cache Storage read here: for a file
 * from there Chrome does not keep the compiled code (https://github.com/sivefunc/rn-scanner/pull/PRNUMBER).
 *
 * @throws (rejects) when the file cannot be had or the server refuses it, or when `signal` aborts.
 */
export async function download(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal }).catch((e) => {
    if (signal.aborted) throw e
    return fetch(url, { signal, cache: 'force-cache' })
  })
  if (!response.ok) throw new Error(`cannot fetch ${url}: HTTP ${response.status}`)
  return response
}
