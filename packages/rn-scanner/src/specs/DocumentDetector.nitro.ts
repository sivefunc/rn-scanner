import type { HybridObject } from 'react-native-nitro-modules'

/**
 * The native document detector, implemented in C++ on iOS and Android (Nitro HybridObject).
 * Create it with `createDocumentDetector()`. Its members may be called from any JS thread.
 */
export interface DocumentDetector extends HybridObject<{ ios: 'c++'; android: 'c++' }> {
  /** Version of the C++ core compiled into the native module, semantic versioning ("0.0.0"). */
  readonly coreVersion: string
}
