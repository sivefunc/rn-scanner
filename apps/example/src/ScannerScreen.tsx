// The embeddable scanner view with auto-capture, and the straightened page after a capture.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  DocumentScannerView,
  type DocumentScannerViewRef,
  type OverlayStyle,
  type Page,
  type ScannerState,
} from '@sivefunc/react-native-scanner'
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import { assetPath } from './assets'
import { useCameraPermission } from './platform'

const MODEL = require('react-native-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx')
const MANIFEST = require('react-native-scanner-model-docaligner-fastvit-t8/manifest.json')

/** The app's words for each guidance; the library has none of its own. */
const OVERLAY: OverlayStyle = {
  stroke: '#8ab4f8',
  fill: 'rgba(138,180,248,0.25)',
  guidance: {
    'no-document': 'Point the camera at a page',
    partial: 'Fit the whole page in view',
    'too-close': 'Move back',
    'too-far': 'Move closer',
    'bad-angle': 'Hold the phone straight over the page',
    'too-dark': 'More light needed',
    glare: 'Avoid reflections',
    blurred: 'Hold steady to focus',
    moving: 'Hold still',
    'hold-still': 'Hold still…',
    ready: 'Capturing…',
  },
}

/** How the page's corners were found, for the result screen. */
const SOURCES: Record<Page['quadSource'], string> = {
  'around-live': 'Found on the photo, around the live quad',
  'whole-photo': 'Found on the whole photo',
  live: 'Not found on the photo: live quad',
  none: 'Nothing found: whole photo',
}

/** The captured page, how long the capture took, and a way back to the camera. */
function Result({ page, ms, onDone }: { page: Page; ms: number | null; onDone: () => void }) {
  return (
    <View style={styles.fill}>
      <Image source={{ uri: page.croppedUri }} style={styles.fill} resizeMode="contain" />
      <View style={styles.panel}>
        <Text style={styles.text}>
          {SOURCES[page.quadSource]} · {page.filter} · {page.detectorId}
          {ms !== null ? ` · ${ms.toFixed(0)} ms` : ''}
        </Text>
        <Pressable style={styles.button} onPress={onDone}>
          <Text style={styles.buttonText}>Scan again</Text>
        </Pressable>
      </View>
    </View>
  )
}

function Scanner({ modelPath }: { modelPath: string }) {
  const scanner = useRef<DocumentScannerViewRef>(null)
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [torch, setTorch] = useState(false)
  // When the current capture started (auto: the countdown ended; manual: the button), for its time.
  const started = useRef<number | null>(null)
  const [ms, setMs] = useState<number | null>(null)
  // When the camera last started: the tab opened, or "Scan again".
  const opened = useRef(performance.now())

  // The page shown last. The button during an automatic capture gets that capture's page, after
  // `onCapture` did: it is not another one.
  const last = useRef<Page | null>(null)

  const onPage = useCallback((p: Page, trigger: 'auto' | 'button') => {
    if (p === last.current) return
    last.current = p
    const now = performance.now()
    const captureMs = started.current === null ? null : now - started.current
    setMs(captureMs)
    // Read by tools/benchmark/src/captures.ts, release builds included (logcat, ReactNativeJS).
    const { quadSource, timings } = p
    const line = { waitMs: now - opened.current, captureMs, trigger, quadSource, timings }
    // Two decimals: the line stays well under logcat's limit of about 4 KB.
    const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)
    console.log(`RNSCANNER_CAPTURE ${JSON.stringify(line, round)}`)
    started.current = null
    // A failure before this page is over.
    setError(null)
    setPage(p)
  }, [])
  const onCapture = useCallback((p: Page) => onPage(p, 'auto'), [onPage])
  const onDetection = useCallback((s: ScannerState) => {
    if (s.autoCapture.state === 'capturing' && started.current === null) {
      started.current = performance.now()
    }
  }, [])
  const onError = useCallback((e: Error) => {
    // A capture that failed must not lend its start to the next one.
    started.current = null
    // The view leaves off a torch it cannot turn on and reports it here: the button follows.
    if (/torch|flash/i.test(e.message)) setTorch(false)
    setError(e.message)
  }, [])
  const captureNow = () => {
    // During an automatic capture the button gets that capture, which started earlier.
    started.current ??= performance.now()
    scanner.current?.capture().then((p) => onPage(p, 'button'), onError)
  }

  return (
    <View style={styles.fill}>
      <DocumentScannerView
        ref={scanner}
        style={styles.fill}
        manifest={MANIFEST}
        modelPath={modelPath}
        web={webFiles}
        isActive={page === null}
        overlay={OVERLAY}
        onDetection={onDetection}
        onCapture={onCapture}
        onError={onError}
      />
      {page ? (
        <View style={StyleSheet.absoluteFill}>
          <Result
            page={page}
            ms={ms}
            onDone={() => {
              opened.current = performance.now()
              // A state that still said "capturing" after the page came must not start the next time.
              started.current = null
              setPage(null)
              // Auto-capture pauses after each automatic capture until it is re-armed.
              scanner.current?.rearm()
            }}
          />
        </View>
      ) : (
        <View style={styles.controls}>
          {error ? <Text style={[styles.text, styles.fail]}>{error}</Text> : null}
          <View style={styles.row}>
            <Pressable
              style={styles.button}
              onPress={() => {
                scanner.current?.setTorch(!torch)
                setTorch(!torch)
              }}
            >
              <Text style={styles.buttonText}>{torch ? 'Torch off' : 'Torch on'}</Text>
            </Pressable>
            <Pressable style={styles.button} onPress={captureNow}>
              <Text style={styles.buttonText}>Capture</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  )
}

/** Camera permission, then the scanner. */
export function ScannerScreen() {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const [modelPath, setModelPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    assetPath(MODEL).then(setModelPath, (e: unknown) => setError(String(e)))
  }, [])

  if (error) return <Text style={[styles.message, styles.fail]}>{error}</Text>
  if (!hasPermission) {
    return canRequestPermission ? (
      <Pressable style={[styles.button, styles.center]} onPress={requestPermission}>
        <Text style={styles.buttonText}>Allow camera</Text>
      </Pressable>
    ) : (
      <Text style={styles.message}>Camera permission denied: allow it in the system settings.</Text>
    )
  }
  if (!modelPath) return <Text style={styles.message}>Loading model…</Text>
  return <Scanner modelPath={modelPath} />
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'black' },
  panel: { padding: 12, paddingBottom: 32, gap: 8, backgroundColor: '#202124' },
  controls: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 12, paddingBottom: 32 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  text: { color: 'white', fontSize: 13 },
  fail: { color: '#ff6b5e' },
  message: { fontSize: 16, textAlign: 'center', marginTop: 120, paddingHorizontal: 24 },
  center: { alignSelf: 'center', marginTop: 120 },
  button: {
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#1b6ef3',
  },
  buttonText: { color: 'white', fontSize: 16 },
})
