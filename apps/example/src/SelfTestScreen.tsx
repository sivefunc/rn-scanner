// Parity self-test: runs `detectImage` on the end-to-end test's photo and compares the corners
// with what the reference pipeline finds (fixtures/expected-notebook.json: the core in
// WebAssembly and ONNX Runtime Web, in Bun). Natively it checks the native module; in a browser,
// the web detector (its worker, and WebGPU where the browser has it). The photo is read from
// notebook-on-desk-decoded.png, the exact pixels the reference decoded from the JPEG: JPEG decoders
// differ enough to move a corner by more than the tolerance. On iOS it runs twice, on the CPU and
// with CoreML (`coreML`), which must give the same corners.

import { useEffect, useState } from 'react'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  type FrameResult,
  loadDetector,
  type Point,
  parseManifest,
} from '@sivefunc/react-native-scanner'
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import { assetPath } from './assets'
import { loadImage } from './platform'

const MODEL = require('react-native-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx')
const MANIFEST = require('react-native-scanner-model-docaligner-fastvit-t8/manifest.json')
const PHOTO = require('@sivefunc/react-native-scanner/fixtures/notebook-on-desk-decoded.png')
const EXPECTED: {
  quad: Point[]
} = require('@sivefunc/react-native-scanner/fixtures/expected-notebook.json')

/** Largest allowed difference of a corner coordinate, normalized: the native-web parity limit. */
const TOLERANCE = 1e-3
const CORNERS = ['TL', 'TR', 'BR', 'BL']

/** What runs here, for the result lines: the native module or the browser. */
const HERE = Platform.OS === 'web' ? 'browser' : 'native'

interface Outcome {
  /** What ran the model, as the detector reports it: CPU, CoreML or the browser's backend. */
  runner: string
  coreVersion: string
  loadMs: number
  /** First detection (includes warm-up) and a second one. */
  runs: FrameResult[]
  /** Largest corner difference from the reference over both runs; infinite when one has no quad. */
  maxDiff: number
}

const diffOf = ({ quad }: FrameResult) =>
  quad
    ? Math.max(
        ...quad.flatMap((p, i) => {
          const e = EXPECTED.quad[i] as Point
          return [Math.abs(p.x - e.x), Math.abs(p.y - e.y)]
        }),
      )
    : Number.POSITIVE_INFINITY

async function runSelfTest(coreML: boolean): Promise<Outcome> {
  const [modelPath, image] = await Promise.all([assetPath(MODEL), loadImage(PHOTO)])
  const start = performance.now()
  const detector = await loadDetector(parseManifest(MANIFEST), modelPath, {
    web: webFiles,
    coreML,
  })
  const loadMs = performance.now() - start
  try {
    const runs = [await detector.detectImage(image), await detector.detectImage(image)]
    // The web detector has `backend`, the native one `usesCoreML`.
    const { backend, usesCoreML } = detector as { backend?: string | null; usesCoreML?: boolean }
    const native = usesCoreML ? 'CoreML' : coreML ? 'CPU (CoreML did not take the model)' : 'CPU'
    return {
      runner: backend ?? native,
      coreVersion: detector.coreVersion,
      loadMs,
      runs,
      maxDiff: Math.max(...runs.map(diffOf)),
    }
  } finally {
    detector.release()
  }
}

const f6 = (n: number) => n.toFixed(6)
const ms = (n: number) => `${n.toFixed(1)} ms`

/** What to run: on iOS the CPU, then CoreML; elsewhere there is one way to run the model. */
const RUNS = Platform.OS === 'ios' ? [false, true] : [false]

const passes = (o: Outcome) => o.runs.every((r) => !r.error) && o.maxDiff <= TOLERANCE

function Result({ outcome }: { outcome: Outcome }) {
  const last = outcome.runs[outcome.runs.length - 1] as FrameResult
  return (
    <>
      <Text style={styles.heading}>{outcome.runner}</Text>
      <Text style={styles.line}>
        max |{HERE} − reference| = {outcome.maxDiff.toExponential(2)} (limit {TOLERANCE})
      </Text>
      {outcome.runs.map((r, i) =>
        r.error ? (
          <Text key={String(i)} style={[styles.line, styles.fail]}>
            run {i + 1}: {r.error}
          </Text>
        ) : null,
      )}
      <View style={styles.row}>
        <Text style={[styles.cell, styles.head]}>corner</Text>
        <Text style={[styles.cell, styles.head]}>{HERE} x, y</Text>
        <Text style={[styles.cell, styles.head]}>reference x, y</Text>
      </View>
      {CORNERS.map((name, i) => {
        const n = last.quad?.[i]
        const e = EXPECTED.quad[i] as Point
        return (
          <View key={name} style={styles.row}>
            <Text style={styles.cell}>{name}</Text>
            <Text style={styles.cell}>{n ? `${f6(n.x)}, ${f6(n.y)}` : '-'}</Text>
            <Text style={styles.cell}>{`${f6(e.x)}, ${f6(e.y)}`}</Text>
          </View>
        )
      })}
      <Text style={styles.line}>
        found {String(last.found)}, confidence {last.confidence.toFixed(4)}
      </Text>
      <Text style={styles.line}>peaks {last.peaks.map((p) => p.toFixed(4)).join(', ')}</Text>
      <Text style={styles.line}>
        image {last.frame.width}×{last.frame.height}; coverage{' '}
        {last.metrics?.coverage.toFixed(3) ?? '-'}, max angle deviation{' '}
        {last.metrics?.maxAngleDevDeg.toFixed(1) ?? '-'}°, touches edge{' '}
        {String(last.metrics?.touchesEdge ?? '-')}
      </Text>
      <Text style={styles.line}>
        brightness {last.photo.brightness.toFixed(3)}, glare {last.photo.glare.toFixed(4)},
        sharpness {last.photo.sharpness.toFixed(1)}
      </Text>
      <Text style={styles.line}>model load {ms(outcome.loadMs)}</Text>
      {outcome.runs.map((r, i) => (
        <Text key={String(i)} style={styles.line}>
          run {i + 1}: preprocess {ms(r.timings.preprocessMs)}, infer {ms(r.timings.inferMs)},
          decode {ms(r.timings.decodeMs)}
        </Text>
      ))}
    </>
  )
}

/** Shows PASS when every corner coordinate of every run is within 1e-3 of the reference. */
export function SelfTestScreen() {
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const runAll = async () => {
      const done: Outcome[] = []
      // One at a time: they would share the CPU and spoil each other's timings.
      for (const coreML of RUNS) done.push(await runSelfTest(coreML))
      return done
    }
    runAll().then(setOutcomes, (e: unknown) => setError(String(e)))
  }, [])

  if (error) return <Text style={[styles.verdict, styles.fail]}>FAIL: {error}</Text>
  if (!outcomes) return <Text style={styles.verdict}>Running…</Text>

  const pass = outcomes.every(passes)
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={[styles.verdict, pass ? styles.pass : styles.fail]}>
        {pass ? 'PASS' : 'FAIL'}
      </Text>
      {outcomes.map((o) => (
        <Result key={o.runner} outcome={o} />
      ))}
      <Text style={styles.line}>react-native-scanner core {outcomes[0]?.coreVersion}</Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 64, gap: 6 },
  verdict: { fontSize: 32, fontWeight: 'bold', textAlign: 'center', marginTop: 64 },
  pass: { color: '#1b7f3b' },
  fail: { color: '#b3261e' },
  heading: { fontSize: 17, fontWeight: 'bold', marginTop: 12 },
  line: { fontSize: 14 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, fontSize: 13, fontVariant: ['tabular-nums'] },
  head: { fontWeight: 'bold' },
})
