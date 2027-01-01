// The first example of the README.
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from 'rn-scanner'
import { webFiles } from 'rn-scanner/expo'

const MANIFEST = require('rn-scanner-model-docaligner-fastvit-t8/manifest.json')
const MODEL = require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx')

export default function App() {
  const [assets] = useAssets(MODEL)
  const modelPath = assets?.[0]?.localUri
  if (!modelPath) return null
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={MANIFEST}
      modelPath={modelPath}
      {...(webFiles ? { web: webFiles } : {})}
      onCapture={(page: Page) => console.log(page.croppedUri)}
      onError={(e) => console.warn(e.message)}
    />
  )
}
