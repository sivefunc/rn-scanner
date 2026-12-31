// The embeddable scanner on the web: a camera stream in a `<video>`, the detector in a worker,
// the scanner state, an overlay and capture. The parts shared with iOS and Android are in
// scannerView.tsx.

import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { capturePage, pageFromImage } from './capture.web'
import type { WebImage } from './detector.web'
import { type Size, visibleRegion } from './logic'
import type { CaptureOptions } from './page'
import {
  containerStyle,
  type ModelDetectorProps,
  renderOverlayOf,
  type ScannerViewBaseProps,
  type ScannerViewProps,
  toError,
  useScannerCore,
  useViewSize,
} from './scannerView'
import { useDocumentDetector } from './useDocumentDetector.web'
import { useReplaySource } from './useReplaySource'
import { takesPhotos } from './web/photo.web'

export type { DocumentScannerViewRef } from './scannerView'

/** Props of `DocumentScannerView` on the web (see `ScannerViewProps`). */
export type DocumentScannerViewProps = ScannerViewProps<WebImage>

/** The props once the detector is known to be the model's: the only one on the web. */
type ModelViewProps = ScannerViewBaseProps<WebImage> & ModelDetectorProps

/**
 * The camera the view asks for: the back camera where there is one (phones, tablets), else the
 * only one (laptops); 4:3 like the native frames. The browser picks the nearest
 * size the camera has; the frames it delivers are both the preview and what the detector sees.
 */
const camera = (): MediaStreamConstraints => ({
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    // Where the browser takes no photo the frame is the photo, so it is asked larger: printed pages
    // then read almost as well as from the photo, and each detection has more pixels to copy.
    ...(takesPhotos()
      ? { width: { ideal: 1280 }, height: { ideal: 960 } }
      : { width: { ideal: 1920 }, height: { ideal: 1440 } }),
  },
})

/** A video or image filling its view, cropped to keep its aspect ratio (`cover`). */
const COVER: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
}

const sizeOf = (image: WebImage): Size =>
  image instanceof ImageBitmap
    ? { width: image.width, height: image.height }
    : { width: image.naturalWidth, height: image.naturalHeight }

/**
 * Turns the torch of a camera track on or off: a camera constraint in Chrome on Android. A camera
 * without a torch may ignore the constraint without an error, so its capabilities are read after.
 *
 * @throws (rejects) when the torch cannot be turned on.
 */
async function applyTorch(track: MediaStreamTrack, on: boolean): Promise<void> {
  await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
  const { torch } = (track.getCapabilities?.() ?? {}) as { torch?: boolean }
  if (on && !torch) throw new Error('this camera has no torch')
}

/**
 * Plays the camera in `video` while `active`, and gives the frame size once known. The torch
 * stays as asked for when the camera restarts, as on iOS and Android. Failures (no permission, no
 * camera, an insecure page, no torch) go to `onError`.
 */
function useCameraStream(
  video: HTMLVideoElement | null,
  active: boolean,
  onError: (error: Error) => void,
) {
  const [preview, setPreview] = useState<Size | undefined>(undefined)
  const track = useRef<MediaStreamTrack | null>(null)
  const latestOnError = useRef(onError)
  latestOnError.current = onError
  // What the app asked for: each start of the camera gives a new track, with its torch off.
  const torch = useRef(false)
  const updateTorch = useCallback((t: MediaStreamTrack) => {
    applyTorch(t, torch.current).catch((e: unknown) => {
      // Not tried again on the next start, which would report it again. A track that was stopped
      // meanwhile says nothing about the torch.
      if (track.current !== t) return
      torch.current = false
      latestOnError.current(toError(e))
    })
  }, [])

  useEffect(() => {
    if (!video || !active) return
    let stream: MediaStream | null = null
    let stopped = false
    const stop = (s: MediaStream) => {
      for (const t of s.getTracks()) t.stop()
    }
    // `resize` fires when the size is first known and whenever the camera changes it.
    const onResize = () => {
      if (video.videoWidth > 0) setPreview({ width: video.videoWidth, height: video.videoHeight })
    }
    video.addEventListener('resize', onResize)
    if (!navigator.mediaDevices) {
      latestOnError.current(new Error('the camera needs a secure page (HTTPS or localhost)'))
    } else {
      navigator.mediaDevices.getUserMedia(camera()).then(
        (s) => {
          if (stopped) return stop(s)
          stream = s
          track.current = s.getVideoTracks()[0] ?? null
          if (track.current && torch.current) updateTorch(track.current)
          video.srcObject = s
          video.play().catch(() => {})
        },
        (e: unknown) => {
          if (!stopped) latestOnError.current(toError(e))
        },
      )
    }
    return () => {
      stopped = true
      video.removeEventListener('resize', onResize)
      if (stream) stop(stream)
      track.current = null
      video.srcObject = null
    }
  }, [video, active, updateTorch])

  const setTorch = useCallback(
    (on: boolean) => {
      torch.current = on
      if (track.current) updateTorch(track.current)
    },
    [updateTorch],
  )

  return { preview, setTorch }
}

function CameraScanner(props: ModelViewProps) {
  const { manifest, modelPath, threads, web, fallback, isActive = true, onError, style } = props
  const { detector, frameOutput, result, error } = useDocumentDetector({
    manifest,
    modelPath,
    ...(threads ? { threads } : {}),
    ...(web ? { web } : {}),
    ...(fallback ? { fallback } : {}),
  })
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const latestOnError = useRef(onError)
  latestOnError.current = onError
  const reportError = useCallback((e: Error) => latestOnError.current?.(e), [])
  const { preview, setTorch } = useCameraStream(video, isActive, reportError)
  const videoRef = useCallback(
    (v: HTMLVideoElement | null) => {
      setVideo(v)
      if (!v) return () => {}
      const stop = frameOutput(v)
      return () => {
        stop()
        setVideo(null)
      }
    },
    [frameOutput],
  )
  const takePage = useCallback(
    (options: CaptureOptions) =>
      video
        ? capturePage(video, detector, options)
        : Promise.reject(new Error('the camera is not shown')),
    [video, detector],
  )
  const { size, onLayout } = useViewSize()
  const state = useScannerCore(
    props,
    { detector, result, error, preview, takePage, setTorch },
    size,
  )

  return (
    <View style={[containerStyle, style]} onLayout={onLayout}>
      <video ref={videoRef} style={COVER} autoPlay muted playsInline />
      {renderOverlayOf(state, props)}
    </View>
  )
}

/** A still image filling its view (`cover`). */
function ImagePreview({ image }: { image: WebImage }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const { width, height } = sizeOf(image)
    c.width = width
    c.height = height
    c.getContext('2d')?.drawImage(image, 0, 0)
  }, [image])
  return <canvas ref={canvas} style={COVER} />
}

/** No camera: the replay image on show is the preview, and the photo. */
function ReplayScanner(props: ModelViewProps & { replay: readonly WebImage[] }) {
  const { manifest, modelPath, threads, web, fallback, replay, isActive = true } = props
  const { onError, style } = props
  const { detector, result, error } = useDocumentDetector({
    manifest,
    modelPath,
    ...(threads ? { threads } : {}),
    ...(web ? { web } : {}),
    ...(fallback ? { fallback } : {}),
  })
  const { size, onLayout } = useViewSize()
  // Paused (for example while the app shows a page): no images, so nothing is detected.
  const current = useReplaySource(detector, isActive ? replay : NO_IMAGES, {
    ...(onError ? { onError } : {}),
    // What the view shows of an image (`cover` crops the overflow): a page must fit in it.
    visibleRegion: (image) =>
      size.width > 0 && size.height > 0
        ? visibleRegion(image, size, 'cover', false, image)
        : undefined,
  })
  const currentRef = useRef(current)
  currentRef.current = current
  // The image is its own preview: the frame and the preview have the same field.
  const preview = useMemo(() => (current ? sizeOf(current) : undefined), [current])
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
    { detector, result, error, preview, takePage, setTorch: NO_TORCH },
    size,
  )

  return (
    <View style={[containerStyle, style]} onLayout={onLayout}>
      {current ? <ImagePreview image={current} /> : null}
      {renderOverlayOf(state, props)}
    </View>
  )
}

const NO_IMAGES: readonly WebImage[] = []
const NO_TORCH = () => {}

/**
 * A ready-made scanner view for the web: a camera (`getUserMedia`, the back one where there is
 * one) filling the view (`cover`), the detector in a worker on its frames, auto-capture, and a
 * default overlay. A capture takes the frame on show as the photo, finds the page on it again (or
 * keeps the live quad if it cannot), straightens it and encodes both images (see `Page`). Needs a
 * secure page (HTTPS or localhost); the browser asks for camera permission when the view opens.
 * Pass `web` (the URLs of the WebAssembly files). With `source={{ replay }}` it uses still images
 * (`ImageBitmap` or `<img>`) instead of the camera, and needs no permission. Throws with
 * `provider="apple-vision"`, which is iOS only.
 */
export function DocumentScannerView(props: DocumentScannerViewProps) {
  if (props.provider === 'apple-vision') throw new Error('Apple Vision is only available on iOS')
  const { source } = props
  return typeof source === 'object' ? (
    <ReplayScanner {...props} replay={source.replay} />
  ) : (
    <CameraScanner {...props} />
  )
}
