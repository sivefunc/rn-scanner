// The embeddable scanner for iOS and Android: the back camera, the detector, the scanner state, an
// overlay and capture, in one view. The app chooses the overlay's look (or draws its own) and
// receives pages. The parts shared with the web are in scannerView.tsx.

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { type Image, NativeNitroImage } from 'react-native-nitro-image'
import { callback } from 'react-native-nitro-modules'
import {
  type CameraController,
  NativePreviewView,
  type PreviewView,
  type Size,
  type TorchMode,
  useCamera,
  usePhotoOutput,
  usePreviewOutput,
} from 'react-native-vision-camera'
import { capturePage, pageFromImage, photoResolution } from './capture'
import { createDocumentDetector } from './detector'
import { detectorFallback, detectorModel } from './detectorModel'
import { createRefocus, visibleRegion } from './logic'
import type { ModelManifest } from './manifest'
import type { CaptureOptions } from './page'
import { createAppleVisionDetector, DEFAULT_MIN_CONFIDENCE } from './providers/appleVision'
import type { ScannerState } from './scanner'
import {
  containerStyle,
  renderOverlayOf,
  type ScannerViewProps,
  useScannerCore,
  useViewSize,
} from './scannerView'
import { useFrameDetector } from './useDocumentDetector'
import { useReplaySource } from './useReplaySource'

export type { DocumentScannerViewRef } from './scannerView'

/** Props of `DocumentScannerView` (see `ScannerViewProps`). */
export type DocumentScannerViewProps = ScannerViewProps<Image>

/**
 * The detector of `props.provider`, started, with its frame output and latest result. The view is
 * keyed by `provider` (see `DocumentScannerView`), so the detector kind never changes under a
 * mounted view; a new manifest or model path reloads the model.
 */
function useViewDetector(props: DocumentScannerViewProps) {
  const vision = props.provider === 'apple-vision'
  // Apple Vision ignores the model props: kept out of `start`, so changing them does not restart it.
  const manifest = vision ? undefined : props.manifest
  const modelPath = vision ? undefined : props.modelPath
  const fallback = vision ? undefined : props.fallback
  const coreML = vision ? false : (props.coreML ?? false)
  const threads = vision ? undefined : props.threads
  const pair = useMemo(
    () =>
      vision
        ? ({ vision: true, detector: createAppleVisionDetector() } as const)
        : ({ vision: false, detector: createDocumentDetector() } as const),
    [vision],
  )
  const start = useCallback(() => {
    if (pair.vision) return pair.detector.start(DEFAULT_MIN_CONFIDENCE)
    const options = { coreML, ...(threads ? { threads } : {}) }
    // Set whenever `provider` is the model's (ModelDetectorProps).
    return pair.detector.configure(
      detectorModel(manifest as ModelManifest, options),
      modelPath as string,
      detectorFallback(fallback, options),
    )
  }, [pair, manifest, modelPath, fallback, coreML, threads])
  return { detector: pair.detector, ...useFrameDetector(pair.detector, start) }
}

/** Focuses the camera on the page when it stays blurred (see `createRefocus`), while `enabled`. */
function useRefocus(
  controller: CameraController | undefined,
  previewView: RefObject<PreviewView | null>,
  { failing, viewQuad }: ScannerState,
  enabled: boolean,
) {
  const refocus = useMemo(createRefocus, [])
  const seen = useRef<ScannerState['failing'] | null>(null)
  useEffect(() => {
    // Every detection of a page brings a new array. After a missed one the scanner repeats the last
    // state, array included: the page may be gone, so that neither asks nor counts as blurred.
    if (failing === seen.current) return
    seen.current = failing
    if (!refocus.update(failing, performance.now()) || !enabled || !viewQuad) return
    if (!controller?.device.supportsFocusMetering) return
    const x = viewQuad.reduce((sum, p) => sum + p.x, 0) / 4
    const y = viewQuad.reduce((sum, p) => sum + p.y, 0) / 4
    const focus = async () => {
      const point = previewView.current?.createMeteringPoint(x, y)
      if (!point) return
      refocus.asked(performance.now())
      // Focus only: metering the exposure on white paper would darken the image. `locked` is what
      // starts a scan on Android: with the default, CameraX 1.7 moves the focus area and leaves the
      // lens where it is (`FocusMeteringControl.kt`, a locking mode without AF). The camera goes
      // back to its continuous autofocus 5 s later (VisionCamera's `autoResetAfter`); on iOS the
      // exposure is held for those 5 s too.
      await controller.focusTo(point, { modes: ['AF'], adaptiveness: 'locked' })
    }
    // A scan that finds nothing, or that the camera stops, changes nothing: it is asked again.
    focus().catch(() => {})
  }, [refocus, controller, previewView, failing, viewQuad, enabled])
}

function CameraScanner(props: DocumentScannerViewProps) {
  const { isActive = true, onError, style, capture, refocus = true } = props
  const { detector, frameOutput, result, error } = useViewDetector(props)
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
  const controller = useCamera({
    device: 'back',
    isActive,
    outputs,
    orientationSource: 'interface',
    torchMode: torch,
    onError: onCameraError,
  })
  const previewView = useRef<PreviewView | null>(null)
  const previewRef = useMemo(
    () =>
      callback((v: PreviewView) => {
        previewView.current = v
      }),
    [],
  )
  useRefocus(controller, previewView, state, refocus)

  return (
    <View style={[containerStyle, style]} onLayout={onLayout}>
      <NativePreviewView
        hybridRef={previewRef}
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
  const { replay, isActive = true, onError, style } = props
  const { detector, result, error } = useViewDetector(props)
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
    <View style={[containerStyle, style]} onLayout={onLayout}>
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
 * the camera, and needs no permission. With `provider="apple-vision"` (iOS only) Apple Vision
 * finds the page instead of the model.
 */
export function DocumentScannerView(props: DocumentScannerViewProps) {
  const { source } = props
  // A new provider is a new detector: remount, rather than swap it under a running camera.
  const key = props.provider ?? 'model'
  return typeof source === 'object' ? (
    <ReplayScanner key={key} {...props} replay={source.replay} />
  ) : (
    <CameraScanner key={key} {...props} />
  )
}
