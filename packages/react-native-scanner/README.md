# react-native-scanner

A document scanner for React Native on iOS, Android and the web. It finds the page in the camera, tells
the user what to fix, takes the photo by itself and gives back the straightened page. Everything runs on the
device: no photo leaves it.

- **One scanner everywhere.** The same C++ core and the same model on the three platforms.
- **A ready-made view, or only the hooks** for your own camera screen.
- **Swappable detector.** A model is a package; the default one is DocAligner FastViT-T8.

```sh
npm install @sivefunc/react-native-scanner
npx @sivefunc/react-native-scanner model # the default model, into assets/models
```

```tsx
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from '@sivefunc/react-native-scanner'
import { webFiles } from '@sivefunc/react-native-scanner/expo' // undefined on iOS and Android
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

const MODEL = require('./assets/models/docaligner-fastvit-t8.onnx')

export function Scan({ onPage }: { onPage: (page: Page) => void }) {
  const [assets] = useAssets(MODEL)
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={manifest}
      modelPath={assets?.[0]?.localUri}
      web={webFiles}
      onCapture={onPage}
    />
  )
}
```

It needs the New Architecture and a few other packages, and one line in `metro.config.js`:
[Installation](https://scanner.joan.engineer/docs/installation) lists them.

[Documentation](https://scanner.joan.engineer/docs) ·
[Changelog](https://github.com/sivefunc/react-native-scanner/blob/main/CHANGELOG.md) ·
[What it was checked on](https://github.com/sivefunc/react-native-scanner#what-it-was-checked-on)

MIT. The web worker contains ONNX Runtime Web and Emscripten's runtime (`THIRD_PARTY_NOTICES`).
