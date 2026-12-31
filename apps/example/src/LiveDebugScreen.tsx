// Live camera debug view: the back camera with the detected quad drawn over it, and the
// detection rate and per-step timings (median over the last 60 s). No stabilizer or quality
// gate: what the detector returns for each frame, as it returns it. A switch picks the model
// package, and "Run 120 s" measures the device (spec §8): it times every step from the camera to
// the screen (perf.ts), shows p50/p95 and logs one `RNSCANNER_BENCH` line that
// tools/benchmark/src/device.ts reads over adb.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  type DocumentDetectorState,
  type FrameResult,
  type Point,
  useDocumentDetector,
} from 'rn-scanner'
// Not exported by the package: the scanner's decisions and the results as they arrive, to time them.
import { subscribeToResults } from 'rn-scanner/src/resultListeners'
import { createScanner } from 'rn-scanner/src/scanner'
import { assetPath } from './assets'
import { type ModelChoice, MODELS } from './models'
import {
  benchLine,
  type P,
  type PerfSample,
  type PerfSummary,
  STEPS,
  stepsOf,
  summarize,
} from './perf'
import { CameraPreview, useCameraPermission, WEB_FILES } from './platform'

/** Length of the performance run, milliseconds (spec §8). */
const RUN_MS = 120_000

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

/**
 * The 120 s run: `start` clears the samples, the results of the next 120 s are kept, then the
 * summary is set and its `benchLine` logged. `remainingS` counts down while it runs.
 */
function usePerfRun(
  detector: DocumentDetectorState['detector'],
  result: FrameResult | null,
  provider: string,
) {
  const samples = useRef<PerfSample[]>([])
  const found = useRef(0)
  /**
   * The result on its way to the screen, its steps so far, and when its listener was done. One that
   * React never drew is replaced by the next, and is not a sample.
   */
  const pending = useRef<{
    result: FrameResult
    steps: Omit<PerfSample, 'drawMs'>
    since: number
  } | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [remainingS, setRemainingS] = useState(0)
  const [summary, setSummary] = useState<PerfSummary | null>(null)
  const running = useRef(false)
  // Subscribed after `useDocumentDetector`, so its state update is already queued when this runs.
  useEffect(() => {
    const scanner = createScanner()
    return subscribeToResults(detector, (r: FrameResult) => {
      const arrivedMs = performance.now()
      if (!running.current || r.error) return
      scanner.push(r)
      const since = performance.now()
      const steps = stepsOf(r.timings, r.frame.timestampMs, arrivedMs)
      pending.current = {
        result: r,
        steps: { ...steps, decideMs: since - arrivedMs },
        since,
      }
    })
  }, [detector])
  // The commit that shows the result. It can be of another one: an error, or the one before.
  useLayoutEffect(() => {
    const p = pending.current
    if (!p || p.result !== result) return
    pending.current = null
    if (result.found) found.current++
    samples.current.push({ ...p.steps, drawMs: performance.now() - p.since })
  }, [result])
  useEffect(() => {
    if (startedAt === null) return
    const tick = setInterval(
      () => setRemainingS(Math.ceil((RUN_MS - (performance.now() - startedAt)) / 1000)),
      1000,
    )
    const end = setTimeout(() => {
      running.current = false
      const s = summarize(samples.current, performance.now() - startedAt, found.current)
      setSummary(s)
      setStartedAt(null)
      // React Native sends console.log to logcat (tag ReactNativeJS), release builds included.
      console.log(benchLine(s, provider, Platform.OS))
    }, RUN_MS)
    return () => {
      running.current = false
      clearInterval(tick)
      clearTimeout(end)
    }
  }, [startedAt, provider])
  const start = () => {
    running.current = true
    pending.current = null
    found.current = 0
    samples.current = []
    setSummary(null)
    setRemainingS(RUN_MS / 1000)
    setStartedAt(performance.now())
  }
  return { running: startedAt !== null, remainingS, summary, start }
}

const ms = (n: number) => `${n.toFixed(1)} ms`
const pp = (p: P | undefined) => (p ? `${p.p50.toFixed(1)}/${p.p95.toFixed(1)}` : '')

/** Memory is read by the host over adb on Android (device.ts); a page cannot read its own. */
const MEMORY_NOTE =
  Platform.OS === 'web' ? 'memory: not measured' : 'memory: read over adb by the host script'

function LiveCamera({ choice, modelPath }: { choice: ModelChoice; modelPath: string }) {
  const { detector, frameOutput, result, error } = useDocumentDetector({
    manifest: choice.manifest,
    modelPath,
    web: WEB_FILES,
  })
  const stats = useStats(result)
  const run = usePerfRun(detector, result, choice.manifest.id)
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
        {run.summary ? (
          <Text style={styles.text}>
            {`120 s run, ${choice.manifest.id}: ${run.summary.detectionsPerS.toFixed(1)} detections/s · p50/p95 ms ${STEPS.filter(
              (k) => k !== 'cameraMs',
            )
              .map((k) => `${k.slice(0, -2)} ${pp(run.summary?.[k])}`)
              .join(', ')} · ${MEMORY_NOTE}`}
          </Text>
        ) : null}
        <Pressable
          style={[styles.runButton, run.running && styles.disabled]}
          disabled={run.running}
          onPress={run.start}
        >
          <Text style={styles.buttonText}>
            {run.running ? `Running… ${run.remainingS} s` : 'Run 120 s'}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

/** One button per model package; the selected one is highlighted. */
function ModelSwitch({ index, onSelect }: { index: number; onSelect: (i: number) => void }) {
  return (
    <View style={styles.switch}>
      {MODELS.map((m, i) => (
        <Pressable
          key={m.manifest.id}
          style={[styles.choice, i === index && styles.chosen]}
          onPress={() => onSelect(i)}
        >
          <Text style={styles.choiceText}>{m.manifest.id}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** Camera permission, then the model switch and the live camera with the detector. */
export function LiveDebugScreen() {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const [index, setIndex] = useState(0)
  // The path with the index it belongs to: right after a switch, the render before the new path
  // arrives must not configure the new manifest with the previous model's file.
  const [model, setModel] = useState<{ index: number; path: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const choice = MODELS[index] as ModelChoice

  useEffect(() => {
    let current = true
    setError(null)
    assetPath(choice.model).then(
      (path) => current && setModel({ index, path }),
      (e: unknown) => current && setError(String(e)),
    )
    return () => {
      current = false
    }
  }, [choice, index])
  const modelPath = model?.index === index ? model.path : null

  if (!hasPermission) {
    return canRequestPermission ? (
      <Pressable style={styles.button} onPress={requestPermission}>
        <Text style={styles.buttonText}>Allow camera</Text>
      </Pressable>
    ) : (
      <Text style={styles.message}>Camera permission denied: allow it in the system settings.</Text>
    )
  }
  return (
    <View style={styles.fill}>
      <ModelSwitch index={index} onSelect={setIndex} />
      {error ? (
        // The switch stays, so another model can be picked.
        <Text style={[styles.message, styles.fail]}>{error}</Text>
      ) : modelPath ? (
        // Keyed by model: a switch starts a new detector, with new statistics.
        <LiveCamera key={choice.manifest.id} choice={choice} modelPath={modelPath} />
      ) : (
        <Text style={[styles.message, styles.light]}>Loading model…</Text>
      )}
    </View>
  )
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
  runButton: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#1b6ef3',
  },
  disabled: { opacity: 0.5 },
  light: { color: 'white' },
  switch: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 8,
    backgroundColor: '#202124',
  },
  choice: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#3c4043',
  },
  chosen: { backgroundColor: '#1b6ef3' },
  choiceText: { color: 'white', fontSize: 13 },
})
