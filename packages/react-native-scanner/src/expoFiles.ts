import type { WebFiles } from './detectorModel'

/**
 * The URLs of the files the web detector downloads, as Expo's Metro serves them: pass it as `web`. Undefined
 * on iOS and Android, where `web` is ignored. Needs `expo-asset`, and `wasm` and `txt` in
 * `resolver.assetExts` of `metro.config.js`.
 */
export const webFiles: WebFiles | undefined = undefined
