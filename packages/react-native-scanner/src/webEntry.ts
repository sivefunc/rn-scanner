// `@sivefunc/react-native-scanner/web`: the whole library with its types on the web, and what only the web has.
// The code is the same, which the bundler picks by platform; import it only from web files.

export * from './index'
export { focusAgain } from './web/focus.web'
export { preloadDetector, type PreloadOptions } from './web/preload.web'
