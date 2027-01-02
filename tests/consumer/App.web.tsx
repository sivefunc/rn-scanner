// The guide's own camera screen for the web (apps/site/content/docs/(web)/web-own-video.mdx).
import { Asset } from 'expo-asset'
import { useCallback, useEffect, useState } from 'react'
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'
import {
  focusAgain,
  type Guidance,
  preloadDetector,
  QUALITY_PRESETS,
  useDocumentDetector,
  useDocumentScanner,
  useRefocus,
} from '@sivefunc/react-native-scanner/web'

const MODEL = Asset.fromModule(require('./assets/models/docaligner-fastvit-t8.onnx')).uri

const SAYS: Partial<Record<Guidance, string>> = { 'too-far': 'Move closer', ready: 'Hold still' }

function MyWebScanner({ modelPath, stream }: { modelPath: string; stream: MediaStream }) {
  const { detector, frameOutput, error } = useDocumentDetector({
    manifest,
    modelPath,
    web: webFiles,
  })
  const [view, setView] = useState({ width: 0, height: 0 })
  const { state } = useDocumentScanner(detector, {
    view: { ...view, mode: 'cover' },
    quality: { ...QUALITY_PRESETS.balanced, maxCoverage: 0.8 },
  })
  const [track] = stream.getVideoTracks()
  useRefocus(state, async () => track && focusAgain(track))
  const video = useCallback(
    (v: HTMLVideoElement | null) => {
      if (!v) return
      v.srcObject = stream
      setView({ width: v.clientWidth, height: v.clientHeight })
      return frameOutput(v)
    },
    [stream, frameOutput],
  )
  return (
    <div>
      <video ref={video} autoPlay muted playsInline style={{ width: '100%', objectFit: 'cover' }} />
      {error ?? SAYS[state.guidance] ?? state.guidance}
    </div>
  )
}

export default function App() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  useEffect(() => {
    preloadDetector({ modelPath: MODEL, web: webFiles }).catch(() => {})
  }, [])
  const open = () => navigator.mediaDevices.getUserMedia({ video: true }).then(setStream)
  return stream ? (
    <MyWebScanner modelPath={MODEL} stream={stream} />
  ) : (
    <button type="button" onClick={open}>
      Open the camera
    </button>
  )
}
