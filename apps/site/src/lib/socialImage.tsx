// The image that a link to a page shows in a chat or a social network: its title over a dithered photo, in its color.
import { ImageResponse } from 'next/og'
import jpeg from 'jpeg-js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEVELOP, type Hue, type Photo, TONES } from '@/photos/catalog'
import { clamp, cover } from '@/photos/geometry'
import { encodePng } from './png'

const SIZE = { width: 1200, height: 630 } as const
/** Side of a dot, in pixels. Large, so that it survives being shrunk and compressed by the network that shows it. */
const DOT = 5
/** The 4x4 Bayer matrix, as in the shader of the page's pictures. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((n) => (n + 0.5) / 16)

const pathOf = (path: string) => join(process.cwd(), path)
const font = readFileSync(pathOf('src/fonts/ScannerTitle.ttf'))
const readPhoto = (photo: Photo) =>
  jpeg.decode(readFileSync(pathOf(`public/photos/${photo}.jpg`)), { useTArray: true })

const backgrounds = new Map<string, string>()
/** The photo in the five tones of a color, darker at the bottom, where the title is. */
function backgroundOf(photo: Photo, hue: Hue): string {
  const key = `${photo} ${hue}`
  const made = backgrounds.get(key)
  if (made) return made
  const { data, width, height } = readPhoto(photo)
  const [columns, rows] = [SIZE.width / DOT, SIZE.height / DOT]
  const crop = cover({ width, height }, SIZE)
  const [gamma, gain, offset] = DEVELOP[photo]
  const tones = new Uint8Array(columns * rows)
  for (let row = 0; row < rows; row++) {
    const shade = 1 - 0.94 * clamp((row / rows - 0.2) / 0.45)
    for (let column = 0; column < columns; column++) {
      const x = Math.floor((crop.x + ((column + 0.5) / columns) * crop.width) * width)
      const y = Math.floor((crop.y + ((row + 0.5) / rows) * crop.height) * height)
      const at = (y * width + x) * 4
      const gray = (0.3 * data[at]! + 0.59 * data[at + 1]! + 0.11 * data[at + 2]!) / 255
      const level = clamp(gray ** gamma * gain + offset) * shade * 4
      const whole = Math.floor(level)
      const up = level - whole > BAYER[(row % 4) * 4 + (column % 4)]! ? 1 : 0
      tones[row * columns + column] = Math.min(4, whole + up)
    }
  }
  const png = encodePng(tones, columns, rows, TONES[hue], DOT)
  const url = `data:image/png;base64,${png.toString('base64')}`
  backgrounds.set(key, url)
  return url
}

export function socialImage(title: string, photo: Photo, hue: Hue): ImageResponse {
  // 0.43 is about the width of a letter of this font for its height. A long title with spaces takes two lines.
  const inOneLine = 1060 / (title.length * 0.43)
  const isLong = inOneLine < 120 && title.includes(' ')
  const size = isLong ? clamp(inOneLine * 1.6, 90, 150) : clamp(inOneLine, 64, 190)
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        width: '100%',
        height: '100%',
        padding: '0 64px 52px',
        background: TONES[hue][0],
        color: '#fff',
        fontFamily: 'Title',
      }}
    >
      <img
        src={backgroundOf(photo, hue)}
        alt=""
        {...SIZE}
        style={{ position: 'absolute', top: 0, left: 0 }}
      />
      <div style={{ display: 'flex', fontSize: size, lineHeight: 0.95, letterSpacing: '-0.03em' }}>
        {title}
      </div>
      <div style={{ display: 'flex', marginTop: 22, fontSize: 38, color: TONES[hue][3] }}>
        react-native-scanner
      </div>
    </div>,
    { ...SIZE, fonts: [{ name: 'Title', data: font, style: 'normal', weight: 400 }] },
  )
}
