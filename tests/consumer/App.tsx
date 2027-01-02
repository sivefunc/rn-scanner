// The first example of the README.
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from '@sivefunc/react-native-scanner'
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

const MODEL = require('./assets/models/docaligner-fastvit-t8.onnx')

export default function App() {
  const [assets] = useAssets(MODEL)
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={manifest}
      modelPath={assets?.[0]?.localUri}
      web={webFiles}
      onCapture={(page: Page) => console.log(page.croppedUri)}
      onError={(e) => console.warn(e.message)}
    />
  )
}
