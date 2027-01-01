// The embeddable scanner on the web: a camera stream in a `<video>`, the detector in a worker,
// the scanner state, an overlay and capture. The parts shared with iOS and Android are in
// scannerView.tsx.

import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { capturePage, pageFromImage, sizeOf } from './capture.web'
import type { WebImage } from './detector.web'
import { ScannerError } from './errors'
import type { Size } from './logic'
import type { CaptureOptions } from './page'
import {
  cameraFailed,
  containerStyle,
  type ModelDetectorProps,
  renderOverlayOf,
  type ScannerViewBaseProps,
  type ScannerViewProps,
  useReplayScanner,
  useScannerCore,
  useViewSize,
} from './scannerView'
import { useDocumentDetector } from './useDocumentDetector.web'
import { useRefocus } from './useRefocus'
import { cameraError } from './web/camera.web'
import { focusAgain } from './web/focus.web'
import { videoSize } from './web/photo.web'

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
const camera = (width: number, height: number): MediaStreamConstraints => ({
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: width },
    height: { ideal: height },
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
 * Plays the camera in `video` while `active`, asking for frames of `width` x `height`, and gives the size
 * they have once known. With `refocus` true it focuses again as the camera opens. The torch
 * stays as asked for when the camera restarts, as on iOS and Android. Failures (no permission, no
 * camera, an insecure page, no torch, a camera that goes away) go to `onError`.
 */
function useCameraStream(
  video: HTMLVideoElement | null,
  active: boolean,
  { width, height }: Size,
  refocus: ScannerViewProps<WebImage>['refocus'],
  onError: (error: ScannerError) => void,
) {
  const [preview, setPreview] = useState<Size | undefined>(undefined)
  const track = useRef<MediaStreamTrack | null>(null)
  const latestOnError = useRef(onError)
  latestOnError.current = onError
  const latestRefocus = useRef(refocus)
  latestRefocus.current = refocus
  // What the app asked for: each start of the camera gives a new track, with its torch off.
  const torch = useRef(false)
  const updateTorch = useCallback((t: MediaStreamTrack) => {
    applyTorch(t, torch.current).catch((e: unknown) => {
      // Not tried again on the next start, which would report it again. A track that was stopped
      // meanwhile says nothing about the torch.
      if (track.current !== t) return
      torch.current = false
      latestOnError.current(cameraError(e))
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
      latestOnError.current(
        new ScannerError('camera-insecure', 'the camera needs a secure page (HTTPS or localhost)'),
      )
    } else {
      navigator.mediaDevices.getUserMedia(camera(width, height)).then(
        (s) => {
          if (stopped) return stop(s)
          stream = s
          const t = s.getVideoTracks()[0] ?? null
          track.current = t
          // `ended` fires when the camera goes away by itself (unplugged, permission withdrawn), not
          // for our own `stop()`. The video then stays on its last frame and nothing else fails.
          t?.addEventListener('ended', () => {
            if (!stopped)
              latestOnError.current(new ScannerError('camera-stopped', 'the camera stopped'))
          })
          if (t && torch.current) updateTorch(t)
          // Now and then Chrome's autofocus settles wrong as the camera opens, and stays there: on a budget
          // phone after 7 of 13 openings in one stretch, and after none of 39 later. The page may then be
          // too blurred to be found, and `useRefocus` needs one.
          if (t && latestRefocus.current === true) focusAgain(t).catch(() => {})
          video.srcObject = s
          video.play().catch(() => {})
        },
        (e: unknown) => {
          if (!stopped) latestOnError.current(cameraError(e))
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
  }, [video, active, width, height, updateTorch])

  const setTorch = useCallback(
    (on: boolean) => {
      torch.current = on
      if (track.current) updateTorch(track.current)
    },
    [updateTorch],
  )

  const focus = useCallback(async () => {
    if (track.current) await focusAgain(track.current)
  }, [])

  return { preview, setTorch, focus }
}

function CameraScanner(props: ModelViewProps) {
  const { isActive = true, onError, style, capture, refocus = true } = props
  const { detector, frameOutput, result, error, errorCode } = useDocumentDetector(props)
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const { preview, setTorch, focus } = useCameraStream(
    video,
    isActive,
    videoSize(capture),
    refocus,
    (e) => cameraFailed(e, (known) => onError?.(known)),
  )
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
    { detector, result, error, errorCode, preview, takePage, setTorch },
    size,
  )
  // The whole picture: a point of the browser's camera also moves its exposure, and white paper would
  // darken the image.
  useRefocus(state, focus, { enabled: refocus !== false })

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
    let shown = true
    const draw = () => {
      if (!shown) return
      const { width, height } = sizeOf(image)
      c.width = width
      c.height = height
      c.getContext('2d')?.drawImage(image, 0, 0)
    }
    // An `<img>` that is still loading has no size yet, and drawing one that failed to load throws:
    // it stays undrawn, and its detection has the error.
    if (image instanceof HTMLImageElement && !(image.complete && image.naturalWidth > 0)) {
      image.decode().then(draw, () => {})
    } else {
      draw()
    }
    return () => {
      shown = false
    }
  }, [image])
  return <canvas ref={canvas} style={COVER} />
}

/** No camera: the replay image on show is the preview, and the photo. */
function ReplayScanner(props: ModelViewProps & { replay: readonly WebImage[] }) {
  const { current, state, onLayout } = useReplayScanner(
    props,
    useDocumentDetector(props),
    pageFromImage,
  )
  return (
    <View style={[containerStyle, props.style]} onLayout={onLayout}>
      {current ? <ImagePreview image={current} /> : null}
      {renderOverlayOf(state, props)}
    </View>
  )
}

/**
 * A ready-made scanner view for the web: a camera (`getUserMedia`, the back one where there is
 * one) filling the view (`cover`), the detector in a worker on its frames, auto-capture, and a
 * default overlay. A capture takes a photo (see `capturePage`), finds the page on it again (or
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
