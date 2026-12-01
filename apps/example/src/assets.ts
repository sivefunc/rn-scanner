// Bundled assets as files on the device.

import { Asset } from 'expo-asset'

/** Copies a bundled asset to a file (expo-asset) and returns its absolute path. */
export async function assetPath(module: number): Promise<string> {
  const [asset] = await Asset.loadAsync(module)
  if (!asset?.localUri) throw new Error('the asset has no local file')
  return decodeURIComponent(asset.localUri.replace(/^file:\/\//, ''))
}
