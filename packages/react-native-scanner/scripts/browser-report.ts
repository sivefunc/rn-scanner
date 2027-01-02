// What browser-page.web.ts tells check-browser.ts: a file of its own, as the two are type-checked apart,
// one with the browser's types and the other with Bun's.

import type { Quad } from '../src/types'

/** What the page found, or why it failed. Corners are normalized to the photo. */
export type Report =
  | { readonly error: string }
  | {
      /** What ran the model. */
      /** The build and the files of the `load-finished` event. */
      readonly told: string
      readonly backend: 'webgpu' | 'wasm' | null
      /** The corners on the photo with a page, as a still image and as a camera frame. */
      readonly still: Quad
      readonly frame: Quad | null
      /** The same of a frame with the camera's own planes; of `frame` in a browser without `VideoFrame`. */
      readonly planes: Quad | null
      /** Whether the worker read those planes; null where the page cannot read them either. */
      readonly planesRead: boolean | null
      /** The corners on the photo without a page: none expected. */
      readonly empty: Quad | null
      /** The page cut out of the photo: its size in pixels and its RGBA bytes. */
      readonly page: { readonly width: number; readonly height: number; readonly bytes: number }
    }
