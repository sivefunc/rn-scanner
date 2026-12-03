// The scanner without a camera: still frames (synthetic renders of a page, and a CC0 photo) play
// through the same detector, overlay and auto-capture as a live camera. Runs on the iOS simulator.

import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Platform, Image as RNImage, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  DocumentScannerView,
  type DocumentScannerViewRef,
  type ModelManifest,
  type OverlayStyle,
  type Page,
  type Quad,
  type ScannerState,
} from 'rn-scanner'
import { assetPath } from './assets'
import { type ModelChoice, MODELS } from './models'
import { loadImage, type StillImage, WEB_FILES } from './platform'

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

/** Apple Vision exists only on iOS: the detector switch is shown there only. */
const CAN_USE_VISION = Platform.OS === 'ios'

/** The frame on show and whether frames cycle: kept by `ReplayScreen` across model switches. */
interface ReplayPosition {
  index: number
  setIndex: Dispatch<SetStateAction<number>>
  cycle: boolean
  setCycle: Dispatch<SetStateAction<boolean>>
}

interface ReplayProps {
  manifest: ModelManifest
  modelPath: string
  frames: StillImage[]
  /** Switches to the next of `MODELS`. */
  onNextModel: () => void
  /** Kept across model switches, so two models can be compared on the same frame. */
  position: ReplayPosition
}

function Replay({ manifest, modelPath, frames, onNextModel, position }: ReplayProps) {
  const { index, setIndex, cycle, setCycle } = position
  const [vision, setVision] = useState(false)
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scanner = useRef<DocumentScannerViewRef>(null)
  // While an auto-capture runs the frame stays, so the page shown is labeled with its own frame.
  const [capturing, setCapturing] = useState(false)
  // One image at a time, so each frame is held steady, as a person holding a page would.
  const replay = useMemo(() => [frames[index] as StillImage], [frames, index])
  const onCapture = useCallback((p: Page) => setPage(p), [])
  const rescan = () => {
    setPage(null)
    // Auto-capture pauses after each automatic capture until it is re-armed.
    scanner.current?.rearm()
  }
  const onError = useCallback((e: Error) => setError(e.message), [])
  // The latest quad, shown as numbers to compare the two detectors on the same frame.
  const [quad, setQuad] = useState<Quad | null>(null)
  const onDetection = useCallback((s: ScannerState) => {
    setQuad(s.quad)
    setCapturing(s.autoCapture.state === 'capturing')
  }, [])

  // `index` is a dependency on purpose: each frame gets its full time, also after "Next frame".
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (!cycle || page || capturing) return
    const timer = setTimeout(() => setIndex((i) => (i + 1) % frames.length), DWELL_MS)
    return () => clearTimeout(timer)
  }, [cycle, page, capturing, index, frames.length, setIndex])

  return (
    <View style={styles.fill}>
      <DocumentScannerView
        ref={scanner}
        style={styles.fill}
        provider={vision ? 'apple-vision' : 'model'}
        manifest={manifest}
        modelPath={modelPath}
        web={WEB_FILES}
        source={{ replay }}
        isActive={page === null}
        overlay={OVERLAY}
        onCapture={onCapture}
        onDetection={onDetection}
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
              · {page.filter} · {page.detectorId}
            </Text>
            <Pressable style={styles.button} onPress={rescan}>
              <Text style={styles.buttonText}>Scan again</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.controls}>
          {error ? <Text style={[styles.text, styles.fail]}>{error}</Text> : null}
          <Text style={styles.text}>
            Frame {index + 1}/{frames.length} · {vision ? 'Apple Vision' : manifest.id}
          </Text>
          <Text style={styles.text}>
            {quad ? quad.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join('  ') : 'no quad'}
          </Text>
          <View style={styles.row}>
            {CAN_USE_VISION ? (
              <Pressable style={styles.button} onPress={() => setVision(!vision)}>
                <Text style={styles.buttonText}>{vision ? 'Use model' : 'Use Vision'}</Text>
              </Pressable>
            ) : null}
            {vision || MODELS.length < 2 ? null : (
              <Pressable style={styles.button} onPress={onNextModel}>
                <Text style={styles.buttonText}>Model</Text>
              </Pressable>
            )}
            <Pressable style={styles.button} onPress={() => setCycle(!cycle)}>
              <Text style={styles.buttonText}>{cycle ? 'Pause' : 'Cycle'}</Text>
            </Pressable>
            <Pressable
              style={styles.button}
              disabled={capturing}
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

/** Loads the chosen model and the frames, then the scanner. No camera and no permission. */
export function ReplayScreen() {
  const [modelIndex, setModelIndex] = useState(0)
  // The path with the index it belongs to, so a switch never pairs a manifest with another file.
  const [model, setModel] = useState<{ index: number; path: string } | null>(null)
  const [frames, setFrames] = useState<StillImage[] | null>(null)
  // A model that does not load, and frames that do not load: only the first has a way out.
  const [error, setError] = useState<string | null>(null)
  const [framesError, setFramesError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [cycle, setCycle] = useState(true)
  const choice = MODELS[modelIndex] as ModelChoice

  useEffect(() => {
    let current = true
    setError(null)
    assetPath(choice.model).then(
      (path) => current && setModel({ index: modelIndex, path }),
      (e: unknown) => current && setError(String(e)),
    )
    return () => {
      current = false
    }
  }, [choice, modelIndex])

  useEffect(() => {
    Promise.all(FRAMES.map(loadImage)).then(setFrames, (e: unknown) => setFramesError(String(e)))
  }, [])

  const onNextModel = useCallback(() => setModelIndex((i) => (i + 1) % MODELS.length), [])

  if (framesError) return <Text style={[styles.message, styles.fail]}>{framesError}</Text>
  if (error) {
    // A model that does not load leaves the switch, so another one can be picked.
    return (
      <View>
        <Text style={[styles.message, styles.fail]}>{error}</Text>
        {MODELS.length < 2 ? null : (
          <Pressable style={[styles.button, styles.spaced]} onPress={onNextModel}>
            <Text style={styles.buttonText}>Next model</Text>
          </Pressable>
        )}
      </View>
    )
  }
  if (model?.index !== modelIndex || !frames) return <Text style={styles.message}>Loading…</Text>
  return (
    <Replay
      manifest={choice.manifest}
      modelPath={model.path}
      frames={frames}
      onNextModel={onNextModel}
      position={{ index, setIndex, cycle, setCycle }}
    />
  )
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
  spaced: { marginTop: 24 },
})
