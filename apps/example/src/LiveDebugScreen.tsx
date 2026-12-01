// Live camera debug view: the back camera with the detected quad drawn over it, and the
// detection rate and per-step timings (median over the last 60 s). No stabilizer or quality
// gate: what the detector returns for each frame, as it returns it.

import { useEffect, useRef, useState } from 'react'
import { type LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native'
import { type FrameResult, type Point, useDocumentDetector } from 'rn-scanner'
import { assetPath } from './assets'
import { CameraPreview, useCameraPermission, WEB_FILES } from './platform'

const MODEL = require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp32.onnx')
const MANIFEST = require('rn-scanner-model-docaligner-fastvit-t8/manifest.json')

/** Statistics window, milliseconds. */
const WINDOW_MS = 60_000

interface Sample {
  /** Camera clock, milliseconds: for the rate. */
  t: number
  /** `performance.now()` when it arrived: for the window, which the interval also checks. */
  at: number
  preprocessMs: number
  inferMs: number
  decodeMs: number
}

interface Stats {
  count: number
  fps: number
  preprocessMs: number
  inferMs: number
  decodeMs: number
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2
}

function statsOf(samples: Sample[]): Stats | null {
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (!first || !last || samples.length < 2) return null
  return {
    count: samples.length,
    fps: ((samples.length - 1) * 1000) / Math.max(1, last.t - first.t),
    preprocessMs: median(samples.map((s) => s.preprocessMs)),
    inferMs: median(samples.map((s) => s.inferMs)),
    decodeMs: median(samples.map((s) => s.decodeMs)),
  }
}

/** Keeps the timings of the results of the last 60 s and summarizes them once a second. */
function useStats(result: FrameResult | null): Stats | null {
  const samples = useRef<Sample[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  useEffect(() => {
    if (!result || result.error) return
    samples.current.push({ t: result.frame.timestampMs, at: performance.now(), ...result.timings })
  }, [result])
  useEffect(() => {
    // Expired here, so the numbers go back to waiting when results stop or only errors come.
    const id = setInterval(() => {
      const list = samples.current
      const oldest = performance.now() - WINDOW_MS
      while (list.length > 0 && (list[0] as Sample).at < oldest) list.shift()
      setStats(statsOf(list))
    }, 1000)
    return () => clearInterval(id)
  }, [])
  return stats
}

/** A 2 px line between two view points. */
function Edge({ a, b, color }: { a: Point; b: Point; color: string }) {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  return (
    <View
      style={{
        position: 'absolute',
        left: (a.x + b.x) / 2 - length / 2,
        top: (a.y + b.y) / 2 - 1,
        width: length,
        height: 2,
        backgroundColor: color,
        transform: [{ rotate: `${angle}rad` }],
      }}
    />
  )
}

/** The found quad of `result` over a view of `size` that shows the frame with `contain`. */
function QuadOverlay({
  result,
  size,
}: {
  result: FrameResult
  size: { width: number; height: number }
}) {
  if (!result.quad || size.width === 0) return null
  // `contain`: the frame scaled to fit inside the view, centered; mirrored like the front preview.
  const { width, height, mirrored } = result.frame
  const scale = Math.min(size.width / width, size.height / height)
  const left = (size.width - width * scale) / 2
  const top = (size.height - height * scale) / 2
  const pts = result.quad.map((p) => {
    const x = left + p.x * width * scale
    return { x: mirrored ? size.width - x : x, y: top + p.y * height * scale }
  })
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {pts.map((p, i) => (
        <Edge key={String(i)} a={p} b={pts[(i + 1) % 4] as Point} color="#2ecc71" />
      ))}
    </View>
  )
}

const ms = (n: number) => `${n.toFixed(1)} ms`

function LiveCamera({ modelPath }: { modelPath: string }) {
  const { frameOutput, result, error } = useDocumentDetector({
    manifest: MANIFEST,
    modelPath,
    web: WEB_FILES,
  })
  const stats = useStats(result)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const onLayout = (e: LayoutChangeEvent) => setSize(e.nativeEvent.layout)

  return (
    <View style={styles.fill} onLayout={onLayout}>
      <CameraPreview frameOutput={frameOutput} />
      {result ? <QuadOverlay result={result} size={size} /> : null}
      <View style={styles.panel}>
        {error ? <Text style={[styles.text, styles.fail]}>{error}</Text> : null}
        {result?.error ? <Text style={[styles.text, styles.fail]}>{result.error}</Text> : null}
        <Text style={styles.text}>
          {stats
            ? `${stats.fps.toFixed(1)} fps · p50 preprocess ${ms(stats.preprocessMs)}, infer ${ms(stats.inferMs)}, decode ${ms(stats.decodeMs)} (${stats.count} results, 60 s)`
            : 'waiting for results…'}
        </Text>
        {result ? (
          <Text style={styles.text}>
            frame {result.frame.width}×{result.frame.height} rot {result.frame.rotation}
            {result.frame.mirrored ? ' mirrored' : ''} · found {String(result.found)} · confidence{' '}
            {result.confidence.toFixed(3)} · brightness {result.photo.brightness.toFixed(2)} ·
            sharpness {result.photo.sharpness.toFixed(0)}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

/** Camera permission, then the live camera with the detector. */
export function LiveDebugScreen() {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const [modelPath, setModelPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    assetPath(MODEL).then(setModelPath, (e: unknown) => setError(String(e)))
  }, [])

  if (error) return <Text style={[styles.message, styles.fail]}>{error}</Text>
  if (!hasPermission) {
    return canRequestPermission ? (
      <Pressable style={styles.button} onPress={requestPermission}>
        <Text style={styles.buttonText}>Allow camera</Text>
      </Pressable>
    ) : (
      <Text style={styles.message}>Camera permission denied: allow it in the system settings.</Text>
    )
  }
  if (!modelPath) return <Text style={styles.message}>Loading model…</Text>
  return <LiveCamera modelPath={modelPath} />
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'black' },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 12,
    paddingBottom: 32,
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  text: { color: 'white', fontSize: 13, fontVariant: ['tabular-nums'] },
  fail: { color: '#ff6b5e' },
  message: { fontSize: 16, textAlign: 'center', marginTop: 120, paddingHorizontal: 24 },
  button: {
    alignSelf: 'center',
    marginTop: 120,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#1b6ef3',
  },
  buttonText: { color: 'white', fontSize: 16 },
})
