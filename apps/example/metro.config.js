// Metro configuration: Expo's defaults, plus `.onnx` files as assets, so the example can bundle
// the model of the model package and copy it to a file with expo-asset.
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.resolver.assetExts.push('onnx')

module.exports = config
