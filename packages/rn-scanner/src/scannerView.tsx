// The part of `DocumentScannerView` that is the same on every platform: its props, the scanner
// state, capture and the overlay. DocumentScannerView.tsx (iOS, Android) and
// DocumentScannerView.web.tsx add the camera and the replay preview.

import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type LayoutChangeEvent,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native'
import { createCaptureRunner } from './captureRunner'
import type { FallbackModel, WebFiles } from './detectorModel'
import { createRefocus, type Size } from './logic'
import type { ModelManifest } from './manifest'
import { Overlay, type OverlayStyle } from './Overlay'
import type { CaptureOptions, CaptureSettings, Page } from './page'
import { resultError } from './resultError'
import type { ScannerOptions, ScannerState } from './scanner'
import type { FrameResult, PageFilter } from './types'
import { type ScannerDetector, useDocumentScanner } from './useDocumentScanner'
import { useReplaySource } from './useReplaySource'

/** What the `ref` of `DocumentScannerView` gives. */
export interface DocumentScannerViewRef {
  /**
   * Takes a picture now and turns it into a page (see `Page`). A call while a capture is running
   * returns that capture's promise. Rejects when the photo cannot be taken, read or saved, or when
   * the detector fails on it and no page was in view. A page taken this way pauses auto-capture as
   * an automatic one does (see `rearm`), so the page left in view is not taken again by itself.
   */
  capture(): Promise<Page>
  /**
   * Re-arms auto-capture: after an automatic capture it stays paused (`autoCapture.state` is
   * `paused`) until this is called, unless the `autoCapture` prop sets `rearmAfterMs`. Also
   * forgets the document and any countdown. `capture()` works while paused. An automatic capture
   * that failed re-arms by itself (its error goes to `onError`).
   */
  rearm(): void
  /** Turns the torch on or off; devices without one report it through `onError`. */
  setTorch(on: boolean): void
}

/** The default detector of `DocumentScannerView`: an ONNX model, the same on every platform. */
export interface ModelDetectorProps {
  /** `'model'` (default): the model of `manifest` and `modelPath`. */
  readonly provider?: 'model'
  /** The model's manifest. Keep its identity stable: a new object reloads the model. */
  readonly manifest: ModelManifest
  /** Absolute path of the model file on the device, without a `file://` prefix; on the web, its URL. */
  readonly modelPath: string
  /**
   * A second model for when this one finds nothing; none by default (see `FallbackModel`). Keep
   * its identity stable: a new object reloads both models. Pages it found get its `detectorId`.
   */
  readonly fallback?: FallbackModel
  /** iOS only, default false: runs the model with CoreML (see `DetectorOptions.coreML`). */
  readonly coreML?: boolean
  /** Threads the model runs on: default 2, on the web 1 (see `DetectorOptions.threads`). */
  readonly threads?: number
}

/**
 * Apple Vision instead of the model (`useAppleVisionDetector`), iOS only: the view throws on
 * Android and the web. Opt-in: its results differ from the model's. Pages get the `detectorId`
 * `'apple-vision'`.
 */
export interface AppleVisionDetectorProps {
  readonly provider: 'apple-vision'
  /** Ignored: allowed so an app can switch `provider` without changing the other props. */
  readonly manifest?: ModelManifest
  /** Ignored, as `manifest`. */
  readonly modelPath?: string
  /** Ignored, as `manifest`. */
  readonly fallback?: FallbackModel
  /** Ignored, as `manifest`. */
  readonly coreML?: boolean
  /** Ignored, as `manifest`. */
  readonly threads?: number
}

/**
 * Props of `DocumentScannerView`; `I` is the platform's still image (`Image` of
 * `react-native-nitro-image` on iOS and Android, `ImageBitmap` or `HTMLImageElement` on the web).
 * The detector is the model's (`ModelDetectorProps`) or, on iOS, Apple Vision's
 * (`AppleVisionDetectorProps`). Changing `provider` remounts the view's camera.
 */
export type ScannerViewProps<I> = ScannerViewBaseProps<I> &
  (ModelDetectorProps | AppleVisionDetectorProps)

/** The props of `DocumentScannerView` that do not depend on the detector. */
export interface ScannerViewBaseProps<I> {
  /**
   * Where the images come from. `'camera'` (default): the back camera. `{ replay }`: no camera and
   * no permission; the view shows the images in turn as its preview and runs the detector on
   * them (see `useReplaySource`), and `capture()` and auto-capture take the image on show as the
   * photo. For the iOS simulator, tests and demos. Keep `replay` stable: a new array restarts it.
   */
  readonly source?: 'camera' | { readonly replay: readonly I[] }
  /**
   * Web only, and required there: the URLs of the WebAssembly files (see `WebFiles`). Keep it
   * stable: a new object reloads the model. Ignored on iOS and Android.
   */
  readonly web?: WebFiles
  /** Runs the camera. Default true; false stops it, for example while the app shows a page. */
  readonly isActive?: boolean
  /**
   * Auto-capture (see `ScannerOptions.autoCapture`). Default on, sensitivity 0.7, paused after
   * each automatic capture until `ref.rearm()`.
   */
  readonly autoCapture?: ScannerOptions['autoCapture']
  /**
   * When to ask the camera to focus. Its own autofocus can settle at a wrong distance and stay there,
   * and a blurred page is never captured by itself.
   *
   * - `true`, the default: before a page is captured, and whenever it stays blurred. On Android once for
   *   each page, as soon as it is held still, so that the scan runs during the countdown; on the web each
   *   time the camera opens. On iOS only when it stays blurred.
   * - `'blurred'`: only when a page held still stays blurred for 1.5 s, and again every 4 s until it is
   *   sharp.
   * - `false`: never.
   *
   * Safari and Firefox let no page focus the camera, and there it does nothing.
   */
  readonly refocus?: boolean | 'blurred'
  /** Quality limits for `ready` (see `ScannerOptions.quality`). Default `'balanced'`. */
  readonly quality?: ScannerOptions['quality']
  /** The look of captured pages. Default `'color'`. */
  readonly filter?: PageFilter
  /**
   * How a capture finds the page on the photo and the photo's size (see `CaptureSettings`).
   * Default: search around the live quad, then the whole photo; a photo of about 5 MP.
   */
  readonly capture?: CaptureSettings
  /** Look of the default overlay. Ignored with `renderOverlay`. */
  readonly overlay?: OverlayStyle
  /**
   * Draws the overlay instead of the default one, over the whole view, for every scanner state.
   * `state.viewQuad` is in this view's pixels.
   */
  readonly renderOverlay?: (state: ScannerState) => ReactNode
  /** Called with every new scanner state, at the detection rate, on the JS thread. */
  readonly onDetection?: (state: ScannerState) => void
  /** Called with the page of every auto-capture. Pages of `ref.capture()` come from its promise. */
  readonly onCapture?: (page: Page) => void
  /**
   * Called when the model cannot be loaded or fails while it runs (once, not on every frame), the
   * camera fails, or an auto-capture fails.
   */
  readonly onError?: (error: Error) => void
  /** Style of the view; give it a size (for example `flex: 1`). */
  readonly style?: StyleProp<ViewStyle>
  /** `capture()`, `rearm()` and `setTorch()`. */
  readonly ref?: Ref<DocumentScannerViewRef>
}

/** `e` as an Error. */
export const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

const NO_IMAGES: readonly never[] = []
const NO_TORCH = () => {}

/** What a source (the camera, or replayed images) gives the shared part of the view. */
export interface Source {
  readonly detector: ScannerDetector
  readonly result: FrameResult | null
  readonly error: string | null
  /** Size of the stream the preview shows, when known (see `ScannerOptions.view.preview`). */
  readonly preview: Size | undefined
  /** Makes a page from the camera's photo or the replay image on show. */
  takePage(options: CaptureOptions): Promise<Page>
  setTorch(on: boolean): void
}

/** The size of the view, from its layout. */
export function useViewSize() {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout
    setSize({ width, height })
  }, [])
  return { size, onLayout }
}

/**
 * The state, capture and imperative handle shared by both sources, for a view of `size`. Returns
 * the scanner state.
 */
export function useScannerCore<I>(
  props: ScannerViewProps<I>,
  { detector, result, error, preview, takePage, setTorch }: Source,
  size: Size,
) {
  const {
    filter = 'color',
    capture: captureSettings,
    quality,
    autoCapture,
    onDetection,
    onCapture,
    onError,
    ref,
  } = props
  const detectorId =
    props.provider === 'apple-vision'
      ? 'apple-vision'
      : `${props.manifest.id}@${props.manifest.version}`
  const fallbackManifest = props.provider === 'apple-vision' ? undefined : props.fallback?.manifest
  const fallbackDetectorId =
    fallbackManifest && `${fallbackManifest.id}@${fallbackManifest.version}`
  const view = useMemo(() => ({ ...size, mode: 'cover' as const, preview }), [size, preview])

  // The latest props and live values, read by the stable `capture` and the scanner's callbacks.
  const values = {
    filter,
    captureSettings,
    onCapture,
    onDetection,
    onError,
    result,
    detectorId,
    fallbackDetectorId,
    takePage,
  }
  const latest = useRef(values)
  latest.current = values
  const stateRef = useRef<ScannerState | null>(null)
  // Whether the fallback model found the quad the scanner holds. On a frame where nothing is found
  // the scanner keeps the last quad, so the latest result's `fallback` may name the other model.
  const quadByFallback = useRef(false)
  if (result?.found) quadByFallback.current = result.fallback
  // One capture at a time, manual or automatic; made once, it reads the latest values.
  const runner = useMemo(
    () =>
      createCaptureRunner(() => {
        const { filter, captureSettings, result, detectorId, fallbackDetectorId, takePage } =
          latest.current
        const quad = stateRef.current?.quad ?? null
        const live =
          quad && result
            ? {
                quad,
                frame: { width: result.frame.width, height: result.frame.height },
                fallback: quadByFallback.current,
              }
            : null
        return takePage({
          redetect: captureSettings?.redetect,
          margin: captureSettings?.margin,
          photoSize: captureSettings?.photoSize,
          webSource: captureSettings?.webSource,
          filter,
          detectorId,
          ...(fallbackDetectorId ? { fallbackDetectorId } : {}),
          live,
        })
      }),
    [],
  )

  const { state, reset, pause } = useDocumentScanner(detector, {
    quality,
    autoCapture,
    view,
    // Called while the result that completed the countdown is still being handed out: the state,
    // the result and the replay image it belongs to are set but not yet rendered, so the refs
    // the capture reads still hold the previous ones. The capture waits for the render (below).
    onCapture: runner.request,
  })
  stateRef.current = state

  const rearm = useCallback(() => {
    runner.abandon()
    reset()
  }, [runner, reset])
  // A manual page pauses auto-capture like an automatic one; `pause` does nothing while an
  // automatic capture runs (this call then returned that capture's page, whose end decides).
  const capture = useCallback(() => runner.capture(pause), [runner, pause])
  useImperativeHandle(ref, () => ({ capture, rearm, setTorch }), [capture, rearm, setTorch])

  useEffect(() => {
    latest.current.onDetection?.(state)
    runner.flush(
      (page) => latest.current.onCapture?.(page),
      (e) => latest.current.onError?.(toError(e)),
    )
  }, [state, runner])
  useEffect(() => {
    if (error) latest.current.onError?.(new Error(error))
  }, [error])
  // A model that fails gives the same error on every frame: reported when it starts, and again only
  // if the detector worked in between.
  const failing = resultError(result)
  useEffect(() => {
    if (failing) latest.current.onError?.(new Error(failing))
  }, [failing])

  return state
}

/**
 * Asks the camera to focus on the page (see `createRefocus`), unless `refocus` is false.
 *
 * @param onHold  Whether it is also asked as soon as the page is held still, sharp or not.
 * @param focusAt Makes the camera focus at a point of the view. When it fails, or finds nothing, nothing
 *                changes: it is asked again.
 */
export function useRefocus(
  { failing, viewQuad }: ScannerState,
  refocus: ScannerViewProps<unknown>['refocus'],
  onHold: boolean,
  focusAt: (x: number, y: number) => Promise<void>,
) {
  const rule = useMemo(() => createRefocus(onHold), [onHold])
  const seen = useRef<ScannerState['failing'] | null>(null)
  const latestFocusAt = useRef(focusAt)
  latestFocusAt.current = focusAt
  useEffect(() => {
    // Every detection of a page brings a new array. After a missed one the scanner repeats the last
    // state, array included: the page may be gone, so that neither asks nor counts as blurred.
    if (failing === seen.current) return
    seen.current = failing
    if (!rule.update(failing, performance.now()) || refocus === false || !viewQuad) return
    rule.asked(performance.now())
    const x = viewQuad.reduce((sum, p) => sum + p.x, 0) / 4
    const y = viewQuad.reduce((sum, p) => sum + p.y, 0) / 4
    latestFocusAt.current(x, y).catch(() => {})
  }, [rule, failing, viewQuad, refocus])
}

/**
 * The view without a camera: replays `props.replay` on `detector`, and the image on show is the
 * preview and the photo. Returns that image (null until the first result) with the scanner state and
 * the view's `onLayout`.
 *
 * @param pageFromImage The platform's `pageFromImage`.
 */
export function useReplayScanner<
  I,
  D extends ScannerDetector & { detectImage(image: I): Promise<FrameResult> },
>(
  props: ScannerViewProps<I> & { readonly replay: readonly I[] },
  { detector, result, error }: Pick<Source, 'result' | 'error'> & { readonly detector: D },
  pageFromImage: (image: I, detector: D, options: CaptureOptions) => Promise<Page>,
) {
  const { replay, isActive = true, onError } = props
  const { size, onLayout } = useViewSize()
  // Paused (for example while the app shows a page): no images, so nothing is detected.
  const current = useReplaySource<I>(
    detector,
    isActive ? replay : NO_IMAGES,
    onError ? { onError } : {},
  )
  const currentRef = useRef(current)
  currentRef.current = current
  const takePage = useCallback(
    (options: CaptureOptions) => {
      const image = currentRef.current
      return image
        ? pageFromImage(image, detector, options)
        : Promise.reject(new Error('no replay image has been shown yet'))
    },
    [detector, pageFromImage],
  )
  // No `preview`: the image is the frame. A result is handed out before its image renders, so the
  // size of the image on show would be the one before it.
  const state = useScannerCore(
    props,
    { detector, result, error, preview: undefined, takePage, setTorch: NO_TORCH },
    size,
  )
  return { current, state, onLayout }
}

/** The overlay over a preview: the app's own, or the default one. */
export function renderOverlayOf<I>(
  state: ScannerState,
  { renderOverlay, overlay }: ScannerViewProps<I>,
) {
  return renderOverlay ? (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {renderOverlay(state)}
    </View>
  ) : (
    <Overlay state={state} style={overlay} />
  )
}

/** Style of the view's container. */
export const containerStyle = StyleSheet.create({
  container: { overflow: 'hidden', backgroundColor: 'black' },
}).container
