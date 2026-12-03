// Parity self-test: runs `detectImage` on the end-to-end test's photo and compares the corners
// with what the reference pipeline finds (fixtures/expected-notebook.json: the core in
// WebAssembly and ONNX Runtime Web, in Bun). Natively it checks the native module; in a browser,
// the web detector (its worker, and WebGPU where the browser has it). The photo is read from
// notebook-on-desk-decoded.png, the exact pixels the reference decoded from the JPEG: JPEG decoders
// differ enough to move a corner by more than the tolerance.
//
// It runs DocAligner FastViT-T8, not the default model (LCNet-100): this is a check of the
// pipeline, which needs a model that finds the page in this photo, and LCNet-100 finds none in it.
// The reference was made with FastViT-T8 (fixtures/README.md).

import { useEffect, useState } from 'react'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { type FrameResult, loadDetector, type Point, parseManifest } from 'rn-scanner'
import { assetPath } from './assets'
import { loadImage, WEB_FILES } from './platform'

const MODEL = require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp32.onnx')
const MANIFEST = require('rn-scanner-model-docaligner-fastvit-t8/manifest.json')
const PHOTO = require('rn-scanner/fixtures/notebook-on-desk-decoded.png')
const EXPECTED: { quad: Point[] } = require('rn-scanner/fixtures/expected-notebook.json')

/** Largest allowed difference of a corner coordinate, normalized (plan 2 parity rule). */
const TOLERANCE = 1e-3
const CORNERS = ['TL', 'TR', 'BR', 'BL']

/** What runs here, for the result lines: the native module or the browser. */
const HERE = Platform.OS === 'web' ? 'browser' : 'native'

interface Outcome {
  coreVersion: string
  /** ONNX Runtime execution provider of the web detector; undefined natively. */
  backend: string | undefined
  loadMs: number
  /** First detection (includes warm-up) and a second one. */
  runs: FrameResult[]
  maxDiff: number
}

async function runSelfTest(): Promise<Outcome> {
  const [modelPath, image] = await Promise.all([assetPath(MODEL), loadImage(PHOTO)])
  const start = performance.now()
  const detector = await loadDetector(parseManifest(MANIFEST), modelPath, { web: WEB_FILES })
  const loadMs = performance.now() - start
  try {
    const runs = [await detector.detectImage(image), await detector.detectImage(image)]
    const quad = runs[1]?.quad
    let maxDiff = Number.POSITIVE_INFINITY
    if (quad) {
      maxDiff = 0
      quad.forEach((p, i) => {
        const e = EXPECTED.quad[i] as Point
        maxDiff = Math.max(maxDiff, Math.abs(p.x - e.x), Math.abs(p.y - e.y))
      })
    }
    const { backend } = detector as { backend?: string | null }
    return {
      coreVersion: detector.coreVersion,
      backend: backend ?? undefined,
      loadMs,
      runs,
      maxDiff,
    }
  } finally {
    detector.release()
  }
}

const f6 = (n: number) => n.toFixed(6)
const ms = (n: number) => `${n.toFixed(1)} ms`

/** Shows PASS when every corner coordinate is within 1e-3 of the reference. */
export function SelfTestScreen() {
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    runSelfTest().then(setOutcome, (e: unknown) => setError(String(e)))
  }, [])

  if (error) return <Text style={[styles.verdict, styles.fail]}>FAIL: {error}</Text>
  if (!outcome) return <Text style={styles.verdict}>Running…</Text>

  const last = outcome.runs[outcome.runs.length - 1] as FrameResult
  const pass = !last.error && outcome.maxDiff <= TOLERANCE
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={[styles.verdict, pass ? styles.pass : styles.fail]}>
        {pass ? 'PASS' : 'FAIL'}
      </Text>
      <Text style={styles.line}>
        max |{HERE} − reference| = {outcome.maxDiff.toExponential(2)} (limit {TOLERANCE})
      </Text>
      {last.error ? <Text style={[styles.line, styles.fail]}>{last.error}</Text> : null}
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
      <Text style={styles.line}>
        model load {ms(outcome.loadMs)}
        {outcome.backend ? ` · ONNX Runtime ${outcome.backend}` : ''}
      </Text>
      {outcome.runs.map((r, i) => (
        <Text key={String(i)} style={styles.line}>
          run {i + 1}: preprocess {ms(r.timings.preprocessMs)}, infer {ms(r.timings.inferMs)},
          decode {ms(r.timings.decodeMs)}
        </Text>
      ))}
      <Text style={styles.line}>rn-scanner core {outcome.coreVersion}</Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 64, gap: 6 },
  verdict: { fontSize: 32, fontWeight: 'bold', textAlign: 'center', marginTop: 64 },
  pass: { color: '#1b7f3b' },
  fail: { color: '#b3261e' },
  line: { fontSize: 14 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, fontSize: 13, fontVariant: ['tabular-nums'] },
  head: { fontWeight: 'bold' },
})
