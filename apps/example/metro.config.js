// Metro configuration: Expo's defaults, plus `.onnx` and `.wasm` files as assets, so the example
// can bundle the model of the model package (copied to a file with expo-asset on a device) and,
// on the web, serve the WebAssembly files of the detector.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.resolver.assetExts.push('onnx', 'wasm')

module.exports = config
