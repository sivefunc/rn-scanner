// URLs handed to the web detector's worker. The worker runs from a `blob:` URL, which is no base
// for relative URLs: a root-relative asset URL such as Metro's `/assets/?unstable_path=...` fails
// to parse in its `fetch`. The main thread resolves them against the page first.

import type { WebFiles } from '../detectorModel'

/**
 * `modelUrl` and `files` as absolute URLs, resolved against `base` (the page's `location.href`).
 * Absolute URLs (`http:`, `https:`, `blob:`, `data:`, `file:`) stay as they are.
 *
 * @throws TypeError when a URL cannot be parsed against `base`.
 */
export function absoluteUrls(
  modelUrl: string,
  files: WebFiles,
  base: string,
): { modelUrl: string; files: WebFiles } {
  const resolve = (url: string) => new URL(url, base).href
  return {
    modelUrl: resolve(modelUrl),
    files: {
      coreWasm: resolve(files.coreWasm),
      ortWasm: resolve(files.ortWasm),
      ortWasmJspi: resolve(files.ortWasmJspi),
      ortWasmCpu: resolve(files.ortWasmCpu),
    },
  }
}
