import { NitroModules } from 'react-native-nitro-modules'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

export type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** Creates a native document detector (iOS and Android). Each call returns a new instance. */
export function createDocumentDetector(): DocumentDetector {
  return NitroModules.createHybridObject<DocumentDetector>('DocumentDetector')
}
