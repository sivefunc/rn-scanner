// What the example does differently on iOS and Android than on the web (platform.web.tsx): still
// images, the camera permission and the live camera preview.

import { StyleSheet } from 'react-native'
import { type Image, Images } from 'react-native-nitro-image'
import { Camera, type CameraFrameOutput } from 'react-native-vision-camera'
import type { WebFiles } from 'rn-scanner'
import { assetPath } from './assets'

export { useCameraPermission } from 'react-native-vision-camera'

/** A still image `detectImage` takes on this platform. */
export type StillImage = Image

/** Loads a bundled image. */
export async function loadImage(module: number): Promise<StillImage> {
  return Images.loadFromFileAsync(await assetPath(module))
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
