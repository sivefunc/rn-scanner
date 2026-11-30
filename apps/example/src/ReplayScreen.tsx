// The scanner without a camera: still frames (synthetic renders of a page, and a CC0 photo) play
// through the same detector, overlay and auto-capture as a live camera. Runs on the iOS simulator.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Image as RNImage, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Image, Images } from 'react-native-nitro-image'
import { DocumentScannerView, type OverlayStyle, type Page } from 'rn-scanner'
import { assetPath } from './assets'

const MODEL = require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp32.onnx')
const MANIFEST = require('rn-scanner-model-docaligner-fastvit-t8/manifest.json')

/** The frames; the sources are listed in `assets/replay/README.md`. */
const FRAMES = [
  require('../assets/replay/page-straight.png'),
  require('../assets/replay/page-rotated.png'),
  require('../assets/replay/page-tilted.png'),
  require('../assets/replay/page-small.png'),
  require('rn-scanner/fixtures/notebook-on-desk.jpg'),
]

/** How long a frame stays before the next one, in ms: long enough for auto-capture to fire. */
const DWELL_MS = 4000

const OVERLAY: OverlayStyle = {
  stroke: '#8ab4f8',
  fill: 'rgba(138,180,248,0.25)',
  guidance: {
    partial: 'Fit the whole page in view',
    moving: 'Hold still',
    'hold-still': 'Hold still…',
    ready: 'Capturing…',
  },
}

function Replay({ modelPath, frames }: { modelPath: string; frames: Image[] }) {
  const [index, setIndex] = useState(0)
  const [cycle, setCycle] = useState(true)
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string | null>(null)
  // One image at a time, so each frame is held steady, as a person holding a page would.
  const replay = useMemo(() => [frames[index] as Image], [frames, index])
  const onCapture = useCallback((p: Page) => setPage(p), [])
  const onError = useCallback((e: Error) => setError(e.message), [])

  // `index` is a dependency on purpose: each frame gets its full time, also after "Next frame".
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (!cycle || page) return
    const timer = setTimeout(() => setIndex((i) => (i + 1) % frames.length), DWELL_MS)
    return () => clearTimeout(timer)
  }, [cycle, page, index, frames.length])

  return (
    <View style={styles.fill}>
      <DocumentScannerView
        style={styles.fill}
        manifest={MANIFEST}
        modelPath={modelPath}
        source={{ replay }}
        isActive={page === null}
        overlay={OVERLAY}
        onCapture={onCapture}
        onError={onError}
      />
      {page ? (
        <View style={StyleSheet.absoluteFill}>
          <RNImage source={{ uri: page.croppedUri }} style={styles.fill} resizeMode="contain" />
          <View style={styles.panel}>
            <Text style={styles.text}>
              Frame {index + 1}/{frames.length} ·{' '}
              {page.quadSource === 'around-live' || page.quadSource === 'whole-photo'
                ? `found on the image (${page.quadSource})`
                : 'not found on the image'}{' '}
              · {page.filter}
            </Text>
            <Pressable style={styles.button} onPress={() => setPage(null)}>
              <Text style={styles.buttonText}>Scan again</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.controls}>
          {error ? <Text style={[styles.text, styles.fail]}>{error}</Text> : null}
          <Text style={styles.text}>
            Frame {index + 1}/{frames.length}
          </Text>
          <View style={styles.row}>
            <Pressable style={styles.button} onPress={() => setCycle(!cycle)}>
              <Text style={styles.buttonText}>{cycle ? 'Pause' : 'Cycle'}</Text>
            </Pressable>
            <Pressable
              style={styles.button}
              onPress={() => setIndex((i) => (i + 1) % frames.length)}
            >
              <Text style={styles.buttonText}>Next frame</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  )
}

/** Loads the model and the frames, then the scanner. No camera and no permission. */
export function ReplayScreen() {
  const [modelPath, setModelPath] = useState<string | null>(null)
  const [frames, setFrames] = useState<Image[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    assetPath(MODEL).then(setModelPath, (e: unknown) => setError(String(e)))
    Promise.all(FRAMES.map(async (f) => Images.loadFromFileAsync(await assetPath(f)))).then(
      setFrames,
      (e: unknown) => setError(String(e)),
    )
  }, [])

  if (error) return <Text style={[styles.message, styles.fail]}>{error}</Text>
  if (!modelPath || !frames) return <Text style={styles.message}>Loading…</Text>
  return <Replay modelPath={modelPath} frames={frames} />
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'black' },
  panel: { padding: 12, paddingBottom: 32, gap: 8, backgroundColor: '#202124' },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 12,
    paddingBottom: 32,
    gap: 8,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  text: { color: 'white', fontSize: 13 },
  fail: { color: '#ff6b5e' },
  message: { fontSize: 16, textAlign: 'center', marginTop: 120, paddingHorizontal: 24 },
  button: {
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#1b6ef3',
  },
  buttonText: { color: 'white', fontSize: 16 },
})
