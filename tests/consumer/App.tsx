// The first example of the README.
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from 'rn-scanner'
import { webFiles } from 'rn-scanner/expo'
import manifest from 'rn-scanner/models/docaligner-fastvit-t8'

const MODEL = require('./assets/models/docaligner-fastvit-t8.onnx')

export default function App() {
  const [assets] = useAssets(MODEL)
  const modelPath = assets?.[0]?.localUri
  if (!modelPath) return null
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={manifest}
      modelPath={modelPath}
      {...(webFiles ? { web: webFiles } : {})}
      onCapture={(page: Page) => console.log(page.croppedUri)}
      onError={(e) => console.warn(e.message)}
    />
  )
}
