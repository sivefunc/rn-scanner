// Bundled assets on the web: the browser fetches them from the dev server or the exported site.

import { Asset } from 'expo-asset'

/** The URL of a bundled asset (the web counterpart of the file path in assets.ts). */
export async function assetPath(module: number): Promise<string> {
  return Asset.fromModule(module).uri
}
