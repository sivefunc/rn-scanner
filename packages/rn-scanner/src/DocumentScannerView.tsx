// The embeddable scanner: the back camera, the detector, the scanner state, an overlay and
// capture, in one view. The app chooses the overlay's look (or draws its own) and receives pages.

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
import { type Image, NativeNitroImage } from 'react-native-nitro-image'
import { callback } from 'react-native-nitro-modules'
import {
  NativePreviewView,
  type Size,
  type TorchMode,
  useCamera,
  usePhotoOutput,
  usePreviewOutput,
} from 'react-native-vision-camera'
import {
  type CaptureOptions,
  type CaptureSettings,
  capturePage,
  type Page,
  pageFromImage,
  photoResolution,
} from './capture'
import type { ModelManifest } from './manifest'
import { visibleRegion } from './logic'
import { Overlay, type OverlayStyle } from './Overlay'
import type { ScannerOptions, ScannerState } from './scanner'
import type { DocumentDetector, FrameResult, PageFilter } from './specs/DocumentDetector.nitro'
import { useDocumentDetector } from './useDocumentDetector'
import { useDocumentScanner } from './useDocumentScanner'
import { useReplaySource } from './useReplaySource'

/** What the `ref` of `DocumentScannerView` gives. */
export interface DocumentScannerViewRef {
  /**
   * Takes a picture now and turns it into a page (see `Page`). A call while a capture is running
   * returns that capture's promise. Rejects when the photo cannot be taken, read or saved.
   */
  capture(): Promise<Page>
  /** Turns the torch on or off; devices without one report it through `onError`. */
  setTorch(on: boolean): void
}

/** Props of `DocumentScannerView`. */
export interface DocumentScannerViewProps {
  /**
   * Where the images come from. `'camera'` (default): the back camera. `{ replay }`: no camera and
   * no permission; the view shows the images in turn as its preview and runs the detector on
   * them (see `useReplaySource`), and `capture()` and auto-capture take the image on show as the
   * photo. For the iOS simulator, tests and demos. Keep `replay` stable: a new array restarts it.
   */
  readonly source?: 'camera' | { readonly replay: readonly Image[] }
  /** The model's manifest. Keep its identity stable: a new object reloads the model. */
  readonly manifest: ModelManifest
  /** Absolute path of the model file on the device, without a `file://` prefix. */
  readonly modelPath: string
  /** Runs the camera. Default true; false stops it, for example while the app shows a page. */
  readonly isActive?: boolean
  /** Auto-capture (see `ScannerOptions.autoCapture`). Default on, sensitivity 0.7. */
  readonly autoCapture?: ScannerOptions['autoCapture']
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
  /** Called when the model cannot be loaded, the camera fails, or an auto-capture fails. */
  readonly onError?: (error: Error) => void
  /** Style of the view; give it a size (for example `flex: 1`). */
  readonly style?: StyleProp<ViewStyle>
  /** `capture()` and `setTorch()`. */
  readonly ref?: Ref<DocumentScannerViewRef>
}

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)))

/** What the two sources give the shared part of the view. */
interface Source {
  readonly detector: DocumentDetector
  readonly result: FrameResult | null
  readonly error: string | null
  /** Size of the stream the preview shows, when known (see `ScannerOptions.view.preview`). */
  readonly preview: Size | undefined
  /** Makes a page from the camera's photo or the replay image on show. */
  takePage(options: CaptureOptions): Promise<Page>
  setTorch(on: boolean): void
}

/** The size of the view, from its layout. */
function useViewSize() {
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
function useScannerCore(
  {
    manifest,
    filter = 'color',
    capture: captureSettings,
    quality,
    autoCapture,
    onDetection,
    onCapture,
    onError,
    ref,
  }: DocumentScannerViewProps,
  { detector, result, error, preview, takePage, setTorch }: Source,
  size: Size,
) {
  const view = useMemo(() => ({ ...size, mode: 'cover' as const, preview }), [size, preview])

  // The latest props and live values, read by the stable `capture` and the scanner's callbacks.
  const latest = useRef({
    filter,
    captureSettings,
    onCapture,
    onDetection,
    onError,
    result,
    manifest,
    takePage,
  })
  latest.current = {
    filter,
    captureSettings,
    onCapture,
    onDetection,
    onError,
    result,
    manifest,
    takePage,
  }
  const stateRef = useRef<ScannerState | null>(null)
  const running = useRef<Promise<Page> | null>(null)

  const capture = useCallback((): Promise<Page> => {
    if (running.current) return running.current
    const { filter, captureSettings, result, manifest, takePage } = latest.current
    const quad = stateRef.current?.quad ?? null
    const live =
      quad && result
        ? { quad, frame: { width: result.frame.width, height: result.frame.height } }
        : null
    const promise = takePage({
      redetect: captureSettings?.redetect,
      margin: captureSettings?.margin,
      filter,
      detectorId: `${manifest.id}@${manifest.version}`,
      live,
    }).finally(() => {
      running.current = null
    })
    running.current = promise
    return promise
  }, [])

  const { state, reset } = useDocumentScanner(detector, {
    quality,
    autoCapture,
    view,
    onCapture: () => {
      capture()
        .then(
          (page) => latest.current.onCapture?.(page),
          (e: unknown) => latest.current.onError?.(toError(e)),
        )
        // The scanner stays `capturing` until reset: a new countdown starts after this capture.
        .finally(() => reset())
    },
  })
  stateRef.current = state

  useImperativeHandle(ref, () => ({ capture, setTorch }), [capture, setTorch])

  useEffect(() => {
    latest.current.onDetection?.(state)
  }, [state])
  useEffect(() => {
    if (error) latest.current.onError?.(new Error(error))
  }, [error])

  return state
}

/** The overlay over a preview: the app's own, or the default one. */
function renderOverlayOf(
  state: ScannerState,
  { renderOverlay, overlay }: DocumentScannerViewProps,
) {
  return renderOverlay ? (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {renderOverlay(state)}
    </View>
  ) : (
    <Overlay state={state} style={overlay} />
  )
}

function CameraScanner(props: DocumentScannerViewProps) {
  const { manifest, modelPath, isActive = true, onError, style, capture } = props
  const { detector, frameOutput, result, error } = useDocumentDetector({ manifest, modelPath })
  // 4:3 like the frames (`useDocumentDetector`) and Android's preview, so the photo shows what the
  // user and the detector saw and the live quad maps to it unchanged. usePhotoOutput compares the
  // size by value, so a new object per render does not rebuild the session.
  const photoOutput = usePhotoOutput({
    targetResolution: photoResolution(capture?.photoSize),
  })
  // Our own preview output rather than <Camera>'s, to read the resolution the session gave it:
  // the preview is a separate stream, often of another aspect ratio than the frames (Android
  // picks 4:3 for it), and the overlay must know which part of the frames it shows.
  const previewOutput = usePreviewOutput()
  const outputs = useMemo(
    () => [previewOutput, frameOutput, photoOutput],
    [previewOutput, frameOutput, photoOutput],
  )
  const [preview, setPreview] = useState<Size | undefined>(undefined)
  const onPreviewStarted = useMemo(
    () => callback(() => setPreview(previewOutput.currentResolution)),
    [previewOutput],
  )
  // Unset until the app asks: VisionCamera then never touches the torch, which on a device
  // without a flash unit would report an error.
  const [torch, setTorchMode] = useState<TorchMode | undefined>(undefined)
  const setTorch = useCallback((on: boolean) => setTorchMode(on ? 'on' : 'off'), [])
  const takePage = useCallback(
    (options: CaptureOptions) => capturePage(photoOutput, detector, options),
    [photoOutput, detector],
  )
  const { size, onLayout } = useViewSize()
  const state = useScannerCore(
    props,
    { detector, result, error, preview, takePage, setTorch },
    size,
  )

  const latestOnError = useRef(onError)
  latestOnError.current = onError
  const onCameraError = useCallback((e: Error) => latestOnError.current?.(e), [])
  useCamera({
    device: 'back',
    isActive,
    outputs,
    orientationSource: 'interface',
    torchMode: torch,
    onError: onCameraError,
  })

  return (
    <View style={[styles.container, style]} onLayout={onLayout}>
      <NativePreviewView
        style={StyleSheet.absoluteFill}
        previewOutput={previewOutput}
        resizeMode="cover"
        onPreviewStarted={onPreviewStarted}
      />
      {renderOverlayOf(state, props)}
    </View>
  )
}

/** No camera: the replay image on show is the preview, and the photo. */
function ReplayScanner(props: DocumentScannerViewProps & { replay: readonly Image[] }) {
  const { manifest, modelPath, replay, isActive = true, onError, style } = props
  const { detector, result, error } = useDocumentDetector({ manifest, modelPath })
  const { size, onLayout } = useViewSize()
  // Paused (for example while the app shows a page): no images, so nothing is detected.
  const current = useReplaySource(detector, isActive ? replay : NO_IMAGES, {
    onError,
    // What the view shows of an image (`cover` crops the overflow): a page must fit in it.
    visibleRegion: (image) =>
      size.width > 0 && size.height > 0
        ? visibleRegion(image, size, 'cover', false, image)
        : undefined,
  })
  const currentRef = useRef(current)
  currentRef.current = current
  // The image is its own preview: the frame and the preview have the same field.
  const preview = useMemo(
    () => (current ? { width: current.width, height: current.height } : undefined),
    [current],
  )
  const takePage = useCallback(
    (options: CaptureOptions) => {
      const image = currentRef.current
      return image
        ? pageFromImage(image, detector, options)
        : Promise.reject(new Error('no replay image has been shown yet'))
    },
    [detector],
  )
  const state = useScannerCore(
    props,
    {
      detector,
      result,
      error,
      preview,
      takePage,
      setTorch: NO_TORCH,
    },
    size,
  )

  return (
    <View style={[styles.container, style]} onLayout={onLayout}>
      {current ? (
        <NativeNitroImage style={StyleSheet.absoluteFill} image={current} resizeMode="cover" />
      ) : null}
      {renderOverlayOf(state, props)}
    </View>
  )
}

const NO_IMAGES: readonly Image[] = []
const NO_TORCH = () => {}

/**
 * A ready-made scanner view for iOS and Android: the back camera filling the view (`cover`), the
 * detector on its frames, auto-capture, and a default overlay. A capture takes a full-resolution
 * photo, finds the page on it again (or keeps the live quad if it cannot), straightens it and
 * saves both images (see `Page`). Needs camera permission (VisionCamera's `useCameraPermission`)
 * and `react-native-svg` for the default overlay. The UI orientation drives the camera
 * (`orientationSource="interface"`). With `source={{ replay }}` it uses still images instead of
 * the camera, and needs no permission.
 */
export function DocumentScannerView(props: DocumentScannerViewProps) {
  const { source } = props
  return typeof source === 'object' ? (
    <ReplayScanner {...props} replay={source.replay} />
  ) : (
    <CameraScanner {...props} />
  )
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden', backgroundColor: 'black' },
})
