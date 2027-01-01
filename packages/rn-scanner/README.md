# rn-scanner

A document scanner for React Native on iOS, Android and the web. It finds the page in the camera, tells
the user what to fix, takes the photo by itself and gives back the straightened page. Everything runs on the
device: no photo leaves it.

- **One scanner everywhere.** The same C++ core and the same model on the three platforms.
- **A ready-made view, or only the hooks** for your own camera screen.
- **Swappable detector.** A model is a package; the default one is DocAligner FastViT-T8.

```sh
npm install rn-scanner rn-scanner-model-docaligner-fastvit-t8
```

```tsx
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from 'rn-scanner'
import { webFiles } from 'rn-scanner/expo' // undefined on iOS and Android

const MANIFEST = require('rn-scanner-model-docaligner-fastvit-t8/manifest.json')
const MODEL = require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx')

export function Scan({ onPage }: { onPage: (page: Page) => void }) {
  const [assets] = useAssets(MODEL)
  const modelPath = assets?.[0]?.localUri
  if (!modelPath) return null
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={MANIFEST}
      modelPath={modelPath}
      web={webFiles}
      onCapture={onPage}
    />
  )
}
```

It needs the New Architecture and a few other packages, and one line in `metro.config.js`:
[Install](https://github.com/sivefunc/rn-scanner#install) lists them.

[Documentation](https://github.com/sivefunc/rn-scanner#readme) ·
[Changelog](https://github.com/sivefunc/rn-scanner/blob/main/CHANGELOG.md) ·
[What it was checked on](https://github.com/sivefunc/rn-scanner#what-works-today)

MIT. The web worker contains ONNX Runtime Web and Emscripten's runtime (`THIRD_PARTY_NOTICES`).
