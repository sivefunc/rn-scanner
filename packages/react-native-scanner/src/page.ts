// What a capture produces and how it is configured, on every platform.

import { report } from './diagnostics'
import { ScannerError, scannerError } from './errors'
import {
  DEFAULT_REDETECT_MARGIN,
  findPageQuad,
  frameQuadToPhoto,
  type QuadSource,
  type RedetectMode,
  type Size,
} from './logic'
import type { DetectionTimings, FrameResult, PageFilter, Quad, Rect, WarpTimings } from './types'

/**
 * How long each step of a capture took, in milliseconds. The whole photo is saved while the page is
 * straightened and saved, so the steps add up to more than `totalMs`.
 */
export interface CaptureTimings {
  /** The camera taking the photo. 0 for `pageFromImage`, which is given an image. */
  readonly photoMs: number
  /** The photo decoded into an upright bitmap. 0 for `pageFromImage`. */
  readonly decodeMs: number
  /**
   * Finding the page on the photo: the steps of every search added up (one, or two when the first
   * finds nothing). Zeros with `redetect: 'off'`.
   */
  readonly find: DetectionTimings
  /** Straightening the page: the steps of `warpImage`. On the web `copyMs` is 0 after a search, which reads
   * the photo for both. */
  readonly warp: WarpTimings
  /** The whole photo encoded as JPEG and written to a file. */
  readonly saveOriginalMs: number
  /** The page encoded as JPEG and written to a file. */
  readonly savePageMs: number
  /** From the call to the finished page, waits included. */
  readonly totalMs: number
}

/** The timings of no detection: what `addTimings` starts from. */
export const NO_DETECTION: DetectionTimings = {
  startMs: 0,
  copyMs: 0,
  preprocessMs: 0,
  inferMs: 0,
  decodeMs: 0,
  measureMs: 0,
  totalMs: 0,
}

/** Two detections, one after the other, added up; `startMs` is the first one's. */
function addTimings(a: DetectionTimings, b: DetectionTimings): DetectionTimings {
  return {
    startMs: a.startMs || b.startMs,
    copyMs: a.copyMs + b.copyMs,
    preprocessMs: a.preprocessMs + b.preprocessMs,
    inferMs: a.inferMs + b.inferMs,
    decodeMs: a.decodeMs + b.decodeMs,
    measureMs: a.measureMs + b.measureMs,
    totalMs: a.totalMs + b.totalMs,
  }
}

/** A captured page. */
export interface Page {
  /**
   * `file://` URI of the whole photo, upright, as JPEG. On the web an object URL (`blob:`) of
   * the camera frame; free it with `URL.revokeObjectURL` when it is no longer shown.
   */
  readonly originalUri: string
  /**
   * `file://` URI of the straightened page with `filter` applied, as JPEG. On the web an object
   * URL (`blob:`), like `originalUri`.
   */
  readonly croppedUri: string
  /** Width and height of the whole photo, in pixels. */
  readonly originalSize: Size
  /** Corners TL, TR, BR, BL of the page in the photo, normalized 0..1 in the upright photo. */
  readonly quad: Quad
  /** The look applied to `croppedUri`. */
  readonly filter: PageFilter
  /**
   * What found the page: the model manifest's `id@version` (the fallback model's when it found
   * it, see `FallbackModel`), or `'apple-vision'` with that provider.
   */
  readonly detectorId: string
  /**
   * What produced `quad`: found around the live quad, found on the whole photo, the live quad
   * mapped to the photo, or `none` (the whole photo: nothing found and nothing seen live).
   */
  readonly quadSource: QuadSource
  /** How long each step of the capture took. */
  readonly timings: CaptureTimings
}

/**
 * How a capture finds the page on the photo and how large the photo is. Every field is optional.
 */
export interface CaptureSettings {
  /**
   * Where to look for the page on the photo; see `RedetectMode`. Default `'around-live'`: on a
   * large photo the page is often too small for the model when the whole photo is shrunk to its
   * input, and the live quad says where to look.
   */
  readonly redetect?: RedetectMode
  /**
   * For `'around-live'`: the margin added to the live quad's bounding box on each side, as a
   * fraction of the box's width (left, right) and height (top, bottom). Default 0.2
   * (`DEFAULT_REDETECT_MARGIN`).
   */
  readonly margin?: number
  /**
   * Photo resolution (used by `DocumentScannerView`; with your own photo output, pass
   * `photoResolution(photoSize)` to VisionCamera's `usePhotoOutput`). `'document'` (default):
   * about 5 MP, plenty for a page and quicker to process; `'max'`: the largest 4:3 the camera
   * offers; or a size in pixels (portrait). The camera picks the nearest it supports. On the
   * web see `webSource`.
   */
  readonly photoSize?: 'document' | 'max' | Size
  /**
   * Web only: what a capture keeps. Taking a photo stops the video of Chrome on Android for about a
   * second; a frame of the video is there at once.
   *
   * - `'auto'` (default): the video frame on show when it is large enough, else a photo. For
   *   `photoSize: 'document'` 1440x1920 is enough: a page reads nearly as well from it (the guide "The
   *   photo on the web"). For another `photoSize`, that size.
   * - `'photo'`: a photo, unless the frame is already as large as `photoSize`.
   * - `'video'`: always the frame.
   *
   * Without a photo from the browser or the camera, the frame is kept in any case.
   * `DocumentScannerView` asks the camera for the video each choice needs; a `photoSize` in pixels with
   * `'video'` is the size of that video.
   */
  readonly webSource?: 'auto' | 'photo' | 'video'
}

/** What `capturePage` needs besides the camera output and the detector. */
export interface CaptureOptions extends CaptureSettings {
  /** The look of the straightened page. */
  readonly filter: PageFilter
  /** Goes to `Page.detectorId`. */
  readonly detectorId: string
  /** Goes to `Page.detectorId` instead when the fallback model found the page. */
  readonly fallbackDetectorId?: string
  /**
   * The last quad found in the camera frames and the upright size of the frame it was found in,
   * used when the photo yields none; null if there is none. `fallback`: the fallback model found
   * that quad.
   */
  readonly live: {
    readonly quad: Quad
    readonly frame: Size
    readonly fallback?: boolean
  } | null
}

/**
 * Runs a capture and reports how it ended.
 *
 * @throws (rejects) ScannerError when it fails.
 */
export async function observeCapture(run: () => Promise<Page>): Promise<Page> {
  const start = performance.now()
  try {
    const page = await run()
    const { detectorId: detector, quadSource, originalSize, timings } = page
    report({ type: 'capture-finished', detector, quadSource, ...originalSize, timings })
    return page
  } catch (e) {
    const error = scannerError(e, 'capture-photo')
    const { code, message } = error
    report({ type: 'capture-failed', ms: Math.round(performance.now() - start), code, message })
    throw error
  }
}

/**
 * `Page.detectorId` of a capture: the fallback model's id when the quad came from it (found on
 * the photo by the fallback, or the live quad of a frame the fallback answered), else the main
 * model's.
 *
 * @param byFallback Whether the detection on the photo that gave the quad came from the fallback.
 */
export function pageDetectorId(
  options: Pick<CaptureOptions, 'detectorId' | 'fallbackDetectorId' | 'live'>,
  source: QuadSource,
  byFallback: boolean,
): string {
  const fromFallback =
    source === 'live'
      ? options.live?.fallback === true
      : (source === 'around-live' || source === 'whole-photo') && byFallback
  return fromFallback && options.fallbackDetectorId
    ? options.fallbackDetectorId
    : options.detectorId
}

/**
 * Finds the page on a photo, by `options.redetect`, falling back to `options.live` and then to the
 * whole photo (see `findPageQuad`).
 *
 * @param size   Size in pixels of the upright photo.
 * @param detect Runs the detector on the photo, or on the part `crop` of it.
 * @returns The page's quad, what gave it, the `Page.detectorId` it gets, and the time of every
 *   search added up.
 * @throws (rejects) when the detector fails and there is no live quad.
 */
export async function findPage(
  size: Size,
  options: CaptureOptions,
  detect: (crop?: Rect) => Promise<FrameResult>,
): Promise<{ quad: Quad; quadSource: QuadSource; detectorId: string; find: DetectionTimings }> {
  const live = options.live ? frameQuadToPhoto(options.live.quad, options.live.frame, size) : null
  // Whether the detection that gave the quad came from the fallback model.
  let byFallback = false
  let find = NO_DETECTION
  const { quad, source } = await findPageQuad(
    options.redetect ?? 'around-live',
    options.margin ?? DEFAULT_REDETECT_MARGIN,
    live,
    async (crop) => {
      const r = await detect(crop)
      find = addTimings(find, r.timings)
      if (r.error) throw new ScannerError('capture-search', r.error)
      if (r.found) byFallback = r.fallback
      return r.found ? r.quad : null
    },
  )
  return { quad, quadSource: source, detectorId: pageDetectorId(options, source, byFallback), find }
}
