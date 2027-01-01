// The embeddable scanner for iOS and Android: the back camera, the detector, the scanner state, an
// overlay and capture, in one view. The app chooses the overlay's look (or draws its own) and
// receives pages. The parts shared with the web are in scannerView.tsx.

import { useCallback, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { type Image, NativeNitroImage } from 'react-native-nitro-image'
import { callback } from 'react-native-nitro-modules'
import {
  NativePreviewView,
  type PreviewView,
  type Size,
  type TorchMode,
  useCamera,
  usePhotoOutput,
  usePreviewOutput,
} from 'react-native-vision-camera'
import { capturePage, pageFromImage, photoResolution } from './capture'
import { createDocumentDetector, loadInto } from './detector'
import { ScannerError } from './errors'
import type { ModelManifest } from './manifest'
import type { CaptureOptions } from './page'
import {
  createAppleVisionDetector,
  DEFAULT_MIN_CONFIDENCE,
  startVision,
} from './providers/appleVision'
import {
  cameraFailed,
  containerStyle,
  renderOverlayOf,
  type ScannerViewProps,
  useReplayScanner,
  useScannerCore,
  useViewSize,
} from './scannerView'
import { useFrameDetector } from './useDocumentDetector'
import { useRefocus } from './useRefocus'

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
    if (pair.vision) return startVision(pair.detector, DEFAULT_MIN_CONFIDENCE)
    // `manifest` is set whenever `provider` is the model's (ModelDetectorProps).
    if (!modelPath) return undefined
    return loadInto(pair.detector, manifest as ModelManifest, modelPath, {
      coreML,
      ...(threads === undefined ? {} : { threads }),
      ...(fallback ? { fallback } : {}),
    })
  }, [pair, manifest, modelPath, fallback, coreML, threads])
  return { detector: pair.detector, ...useFrameDetector(pair.detector, start) }
}

function CameraScanner(props: DocumentScannerViewProps) {
  const { isActive = true, onError, style, capture, refocus = true } = props
  const { detector, frameOutput, result, error, errorCode } = useViewDetector(props)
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
    { detector, result, error, errorCode, preview, takePage, setTorch },
    size,
  )

  const latestOnError = useRef(onError)
  latestOnError.current = onError
  const onCameraError = useCallback((e: Error) => {
    // VisionCamera tells no kinds of errors apart that are the same on both platforms.
    const error = new ScannerError('camera-failed', e.message, e)
    cameraFailed(error, (known) => latestOnError.current?.(known))
  }, [])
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
  // Not on iOS, where a request also holds the exposure for 5 s (below), and nobody has seen an autofocus
  // that needs it.
  const onHold = refocus === true && Platform.OS === 'android'
  const focusAt = async (x: number, y: number) => {
    if (!controller?.device.supportsFocusMetering) return false
    const point = previewView.current?.createMeteringPoint(x, y)
    // Focus only: metering the exposure on white paper would darken the image. `locked` is what starts a
    // scan on Android: with the default, CameraX 1.7 moves the focus area and leaves the lens where it is
    // (`FocusMeteringControl.kt`, a locking mode without AF). The camera goes back to its continuous
    // autofocus 5 s later (VisionCamera's `autoResetAfter`); on iOS the exposure is held for those 5 s too.
    if (!point) return false
    await controller.focusTo(point, { modes: ['AF'], adaptiveness: 'locked' })
    return true
  }
  useRefocus(state, focusAt, { enabled: refocus !== false, onHold })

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
  const { current, state, onLayout } = useReplayScanner(
    props,
    useViewDetector(props),
    pageFromImage,
  )
  return (
    <View style={[containerStyle, props.style]} onLayout={onLayout}>
      {current ? (
        <NativeNitroImage style={StyleSheet.absoluteFill} image={current} resizeMode="cover" />
      ) : null}
      {renderOverlayOf(state, props)}
    </View>
  )
}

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
