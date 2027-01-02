// The default overlay of `DocumentScannerView`: the page outline and, if the app gives the words,
// the current guidance.

import { StyleSheet, Text, View } from 'react-native'
import Svg, { Polygon } from 'react-native-svg'
import type { Guidance } from './logic'
import type { ScannerState } from './scanner'

/** Look of the default overlay. Colors are any React Native color string. */
export interface OverlayStyle {
  /** Outline of the page. Default white. */
  readonly stroke?: string
  /** Inside of the page. Default white at 20 % opacity. */
  readonly fill?: string
  /**
   * What to tell the user for each guidance, in the app's language. A guidance without a string
   * shows nothing; the library has no built-in text.
   */
  readonly guidance?: Partial<Record<Guidance, string>>
}

/** Width of the outline, in view pixels. */
const STROKE_WIDTH = 3

/** The default overlay: `state.viewQuad` as a polygon, and the guidance text the app gave. */
export function Overlay({ state, style }: { state: ScannerState; style?: OverlayStyle }) {
  const text = style?.guidance?.[state.guidance]
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {state.viewQuad ? (
        // Sized by width and height rather than an absolute-fill style, whose type the web
        // build of react-native-svg does not accept; the parent already fills the view.
        <Svg width="100%" height="100%">
          <Polygon
            points={state.viewQuad.map((p) => `${p.x},${p.y}`).join(' ')}
            stroke={style?.stroke ?? 'white'}
            strokeWidth={STROKE_WIDTH}
            strokeLinejoin="round"
            fill={style?.fill ?? 'rgba(255,255,255,0.2)'}
          />
        </Svg>
      ) : null}
      {text ? (
        <View style={styles.guidance}>
          <Text style={styles.guidanceText}>{text}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  guidance: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 24,
    alignItems: 'center',
  },
  guidanceText: {
    color: 'white',
    fontSize: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
})
