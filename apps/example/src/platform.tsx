// What the example does differently on iOS and Android than on the web (platform.web.tsx): still
// images, the camera permission and the live camera preview.

import { Image as RNImage, StyleSheet } from 'react-native'
import { type Image, Images, loadImage as loadNitroImage } from 'react-native-nitro-image'
import { Camera, type CameraFrameOutput } from 'react-native-vision-camera'
import type { WebFiles } from 'rn-scanner'
import { assetPath } from './assets'

export { useCameraPermission } from 'react-native-vision-camera'

/** A still image `detectImage` takes on this platform. */
export type StillImage = Image

/**
 * Loads a bundled image. In a development build Metro serves it over HTTP, so expo-asset copies it
 * to a file first. In a release build Android embeds it as a drawable resource, which has no file
 * path (expo-asset's `localUri` is then the resource name), so nitro-image loads it from the
 * resource or embedded file itself.
 */
export async function loadImage(module: number): Promise<StillImage> {
  if (RNImage.resolveAssetSource(module)?.uri.startsWith('http')) {
    return Images.loadFromFileAsync(await assetPath(module))
  }
  return loadNitroImage(module)
}

/** The WebAssembly files of the web detector: none on iOS and Android. */
export const WEB_FILES: WebFiles | undefined = undefined

/** The back camera filling its parent with `contain`, feeding `frameOutput`. */
export function CameraPreview({ frameOutput }: { frameOutput: CameraFrameOutput }) {
  return (
    <Camera
      style={StyleSheet.absoluteFill}
      device="back"
      isActive
      outputs={[frameOutput]}
      orientationSource="interface"
      resizeMode="contain"
    />
  )
}
