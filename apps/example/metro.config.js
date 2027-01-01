// Metro configuration: Expo's defaults, plus `.onnx`, `.wasm` and `.txt` files as assets, so the example
// can bundle the model of the model package (copied to a file with expo-asset on a device) and,
// on the web, serve the files of the detector: its WebAssembly and its worker's script (`.js.txt`).
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.resolver.assetExts.push('onnx', 'wasm', 'txt')

module.exports = config
