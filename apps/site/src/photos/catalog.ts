// The site's photos, the colors they are drawn in, and what the library answered for the ones with a page.
// Their sources and licenses are in `public/photos/README.md`.
import answers from './answers.json'

export type Point = readonly [x: number, y: number]
/** Four corners, in the library's order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Point, Point, Point, Point]

/**
 * How each photo is developed before the dither: gamma, gain and offset of its brightness, so that the five
 * tones are all used. A flat white photo would otherwise be one tone.
 */
export const DEVELOP = {
  letter: [0.72, 1, 0],
  'punch-card': [0.9, 1.05, -0.02],
  'card-angle': [0.9, 1.05, -0.02],
  'card-dark': [0.9, 1.05, -0.02],
  'card-blurred': [0.9, 1.05, -0.02],
  'card-glare': [0.9, 1.05, -0.02],
  cafe: [0.62, 1.05, 0],
  clipboard: [1, 1.08, 0],
  drawing: [1.7, 1.02, 0],
  files: [0.85, 1, 0],
  notebook: [1.5, 1.05, 0],
  notebooks: [1.1, 1.05, 0],
  'sticky-notes': [0.85, 1.05, 0],
  typewriter: [1.5, 1.05, 0],
} as const satisfies Record<string, readonly [gamma: number, gain: number, offset: number]>
export type Photo = keyof typeof DEVELOP

/** The photos that fill the letters of a title. */
export const TEXTURES = [
  'letter',
  'clipboard',
  'files',
  'typewriter',
  'punch-card',
  'sticky-notes',
  'notebook',
  'drawing',
  'notebooks',
] as const satisfies readonly Photo[]

export type Hue = 'pink' | 'green' | 'orange' | 'blue' | 'violet' | 'ink'
type Tones = readonly [string, string, string, string, string]
/** Five tones of each color, dark to light. The same values as the CSS variables `--c0` to `--c4`. */
export const TONES: Record<Hue, Tones> = {
  pink: ['#5e0035', '#d9127a', '#ff7fbe', '#ffc9e4', '#fff3f9'],
  green: ['#00382a', '#0a8f5a', '#4fcf94', '#b9f0d4', '#f2faf5'],
  orange: ['#5c2300', '#ee6c00', '#ffab4a', '#ffdcab', '#fff7ec'],
  blue: ['#001f5c', '#1560ea', '#68a8ff', '#c2dcff', '#f2f7ff'],
  violet: ['#23086f', '#6a3dff', '#a78dff', '#dbd1ff', '#f7f4ff'],
  ink: ['#101114', '#3a3d46', '#9a9da7', '#e3e4e8', '#ffffff'],
}
/** For letters over a dark page: without the darkest tone, which would not be seen there. */
export function onDark(hue: Hue): Tones {
  const [, second, third, fourth, fifth] = TONES[hue]
  return [hue === 'ink' ? '#7b7e8a' : second, third, fourth, fifth, '#ffffff']
}

/** What `scripts/answers.ts` got from the library for a photo. */
export interface Answer {
  says: string
  quad: Quad | null
  brightness: number
  glare: number
  sharpness: number
  angle: number | null
}
export const ANSWERS = answers as unknown as Partial<Record<Photo, Answer>>
/** The corners the default model found, in the photo, from 0 to 1. */
export function cornersOf(photo: Photo): Quad {
  const quad = ANSWERS[photo]?.quad
  if (!quad) throw new Error(`no page in ${photo}`)
  return quad
}
