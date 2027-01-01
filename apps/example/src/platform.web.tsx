// What the example does differently on the web than on iOS and Android (platform.tsx).

import { Asset } from 'expo-asset'
import { useCallback, useEffect, useState } from 'react'
import type { WebFiles, WebImage } from 'rn-scanner'

/** A still image `detectImage` takes on this platform. */
export type StillImage = WebImage

/** Loads a bundled image as an `<img>`, decoded. */
export async function loadImage(module: number): Promise<StillImage> {
  const img = document.createElement('img')
  img.src = Asset.fromModule(module).uri
  await img.decode()
  return img
}

/**
 * The WebAssembly files of the web detector, served as assets by Metro (metro.config.js adds
 * `.wasm` to the asset extensions).
 */
export const WEB_FILES: WebFiles = {
  coreWasm: Asset.fromModule(require('rn-scanner/wasm/core.wasm')).uri,
  ortWasm: Asset.fromModule(require('onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm')).uri,
  ortWasmJspi: Asset.fromModule(require('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm')).uri,
  ortWasmCpu: Asset.fromModule(require('onnxruntime-web/ort-wasm-simd-threaded.wasm')).uri,
}

/** The browser asks for the camera when a page opens it, so there is nothing to request first. */
export function useCameraPermission() {
  return { hasPermission: true, canRequestPermission: false, requestPermission: async () => true }
}

/**
 * A camera (the back one where there is one) filling its parent with `contain`, feeding
 * `frameOutput` (the `<video>` ref of `useDocumentDetector`).
 */
export function CameraPreview({
  frameOutput,
}: {
  frameOutput: (video: HTMLVideoElement | null) => () => void
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ref = useCallback(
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
  useEffect(() => {
    if (!video) return
    if (!navigator.mediaDevices) {
      setError('The camera needs a secure page (HTTPS or localhost).')
      return
    }
    let stream: MediaStream | null = null
    let stopped = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        // 4:3 like the native frames; without a size the browser picks its own default.
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
      })
      .then(
        (s) => {
          stream = s
          if (stopped) {
            for (const t of s.getTracks()) t.stop()
            return
          }
          video.srcObject = s
          video.play().catch(() => {})
        },
        (e: unknown) => setError(String(e)),
      )
    return () => {
      stopped = true
      for (const t of stream?.getTracks() ?? []) t.stop()
      video.srcObject = null
    }
  }, [video])
  return (
    <>
      <video
        ref={ref}
        style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'contain' }}
        autoPlay
        muted
        playsInline
      />
      {error ? (
        <div style={{ position: 'absolute', color: '#ff6b5e', padding: 16 }}>{error}</div>
      ) : null}
    </>
  )
}
