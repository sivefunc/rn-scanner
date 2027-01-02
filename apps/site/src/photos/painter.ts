// Draws the site's photos: dithered in the five tones of a color, in their own colors, or partly each.
//
// A browser allows few WebGL contexts (16 in Chrome), and a page can have more pictures than that. So there is one
// context for all, in a canvas that is not on the page, and each picture is copied to the 2D canvas where it goes.
import { cornersOf, DEVELOP, type Photo, type Quad } from './catalog'
import { cover, type Crop, invert, type Size, squareTo } from './geometry'

export interface Scene {
  photo: Photo
  tones: readonly string[]
  crop?: Crop
  /** A second photo that takes the place of the first one, point by point, as `dissolve` goes from 0 to 1. */
  next?: { photo: Photo; tones: readonly string[]; crop?: Crop }
  dissolve?: number
  /** Side of the square that gets one brightness, in CSS pixels. 1 is the finest. */
  cell?: number
  /** How much of the photo shows in its own colors. */
  color?: number
  /** Darkens those colors. */
  dim?: number
  /** How much the heatmaps of the model cover the photo (only `letter` has them). */
  heat?: number
  /** Takes the photo to its darkest tone. */
  fade?: number
  /** Strength of a band of light that crosses the picture, and the clock that moves it, in seconds. */
  light?: number
  time?: number
  /** Darkens the picture from the bottom, for a text there. `reach` is how high the full dark goes, from 0 to 1. */
  shade?: { amount: number; reach: number }
  /**
   * The page taken out of the photo and drawn at `to`, in CSS pixels of the canvas. `from` is its corners in the
   * photo, the ones the model found by default. `reveal` says how much is drawn, from its top.
   */
  page?: { to: Quad; from?: Quad; reveal: number }
  /** Only inside these letters: the alpha of a canvas the size of the picture. */
  letters?: HTMLCanvasElement
}

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0., 1.); }`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D photoA, photoB, heatmap, letters;
uniform vec2 size;
uniform vec4 cropA, cropB;
uniform vec3 tonesA[5], tonesB[5], developA, developB;
uniform mat3 toPage, toPhoto;
uniform bool hasNext, hasLetters, hasPage;
uniform float pixel, cell, dissolve, color, dim, heat, fade, light, time, shade, reach, reveal;
out vec4 result;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Ordered dithering: the 4x4 Bayer matrix.
float bayer(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.));
  int order[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(order[q.y * 4 + q.x]) + .5) / 16.;
}

void main() {
  result = vec4(0.);
  vec2 point = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 dot_ = floor(point / pixel);
  vec2 center = (floor(dot_ / cell) + .5) * cell * pixel;
  if (hasLetters && texture(letters, (dot_ + .5) * pixel / size).a < .5) return;

  // When each point changes: in patches, not at random.
  float turn = .62 * noise(point / size.x * 9.) + .2 * noise(point / size.x * 31.) + .18 * hash(floor(dot_ / 5.));
  bool second = hasNext && dissolve * 1.04 > turn + .02;
  vec4 crop = second ? cropB : cropA;
  vec3 develop = second ? developB : developA;
  vec2 uv = center / size * crop.zw + crop.xy;
  float dark = shade * (1. - smoothstep(reach, reach + .3, 1. - point.y / size.y));
  float lod = max(0., log2(cell * pixel / size.x * crop.z * 1000.) - .2);
  vec3 texel = second ? textureLod(photoB, uv, lod).rgb : textureLod(photoA, uv, lod).rgb;
  float lum = clamp(pow(dot(texel, vec3(.3, .59, .11)), develop.x) * develop.y + develop.z, 0., 1.);

  if (!second) {
    if (color > .001 && color * 1.04 > turn + .02) {
      vec3 own = texture(photoA, point / size * crop.zw + crop.xy).rgb * (1. - dim);
      result = vec4(mix(own, tonesA[0] * .55, dark * .92), 1.);
      if (!hasPage) return;
    }
    lum *= 1. - .8 * heat;
  }
  float band = fract(center.x / size.x * .62 - center.y / size.x * .24 - time * .05);
  lum = (lum + light * exp(-pow((band - .5) / .1, 2.))) * (1. - fade) * (1. - dark);
  if (!second && heat > .001) lum = max(lum, heat * pow(textureLod(heatmap, uv, 0.).r, .7) * 1.2);
  float level = clamp(lum, 0., 1.) * 4.;
  int tone = int(min(4., floor(level) + step(bayer(dot_), fract(level))));
  if (result.a < .5) result = vec4(second ? tonesB[tone] : tonesA[tone], 1.);

  if (hasPage) {
    vec3 at = toPage * vec3(point, 1.);
    vec2 on = at.xy / at.z;
    if (at.z > 0. && all(greaterThanEqual(on, vec2(0.))) && all(lessThanEqual(on, vec2(1.)))) {
      float edge = on.y + .05 * (hash(floor(dot_ / 3.)) - .5), line = reveal * 1.06;
      vec3 from = toPhoto * vec3(on, 1.);
      if (edge < line - .02) result = vec4(textureLod(photoA, from.xy / from.z, 0.).rgb, 1.);
      else if (edge < line + .012 && reveal > 0. && reveal < 1.) result = vec4(1.);
    }
  }
}`

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
/** WebGL reads matrices column by column. */
const columns = (m: readonly number[]) => [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i]!)

export class Painter {
  readonly #canvas = document.createElement('canvas')
  readonly #gl: WebGL2RenderingContext
  readonly #program: WebGLProgram
  readonly #uniforms = new Map<string, WebGLUniformLocation | null>()
  readonly #photos = new Map<string, Promise<void> | { texture: WebGLTexture; size: Size }>()
  readonly #letters = new WeakMap<HTMLCanvasElement, WebGLTexture>()

  /** Throws without WebGL2. `onLost` is called if the browser takes the context away: then it has to be a new one. */
  constructor(onLost: () => void) {
    this.#canvas.addEventListener('webglcontextlost', onLost, { once: true })
    const gl = this.#canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('this browser has no WebGL2')
    this.#gl = gl
    const program = gl.createProgram()
    for (const [type, code] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) ?? 'the shader does not compile')
      }
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    gl.useProgram(program)
    this.#program = program
    // One triangle that covers everything.
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    for (const [unit, name] of ['photoA', 'photoB', 'heatmap', 'letters'].entries()) {
      gl.uniform1i(this.#at(name), unit)
    }
  }

  #at(name: string) {
    let location = this.#uniforms.get(name)
    if (location === undefined) {
      location = this.#gl.getUniformLocation(this.#program, name)
      this.#uniforms.set(name, location)
    }
    return location
  }
  #texture(source: TexImageSource, isPhoto: boolean): WebGLTexture {
    const gl = this.#gl
    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    if (isPhoto) gl.generateMipmap(gl.TEXTURE_2D)
    const wrap = isPhoto ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE
    const smaller = isPhoto ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smaller)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    return texture
  }

  /** The photo, or undefined while it downloads: the first call starts the download. */
  #photo(name: string) {
    const photo = this.#photos.get(name)
    if (photo && !(photo instanceof Promise)) return photo
    if (!photo) {
      const image = new Image()
      image.src = `/photos/${name}.jpg`
      const ready = image.decode().then(
        () => {
          const size = { width: image.naturalWidth, height: image.naturalHeight }
          this.#photos.set(name, { texture: this.#texture(image, true), size })
        },
        // A picture that does not arrive leaves the plain color of its place.
        () => {},
      )
      this.#photos.set(name, ready)
    }
    return undefined
  }
  sizeOf = (photo: Photo): Size | undefined => this.#photo(photo)?.size

  /** Frees the texture of letters that are not used any more. */
  forget(letters: HTMLCanvasElement) {
    const texture = this.#letters.get(letters)
    if (texture) this.#gl.deleteTexture(texture)
    this.#letters.delete(letters)
  }

  /** Draws a scene in a canvas, at its size on the page. False when a photo is not here yet. */
  paint(to: HTMLCanvasElement, scene: Scene): boolean {
    const gl = this.#gl
    const first = this.#photo(scene.photo)
    const second = scene.next ? this.#photo(scene.next.photo) : first
    const heat = scene.heat ? this.#photo('letter-heat') : undefined
    if (!first || !second || (scene.heat && !heat)) return false

    const ratio = pixelRatio()
    const width = Math.max(2, Math.round(to.clientWidth * ratio))
    const height = Math.max(2, Math.round(to.clientHeight * ratio))
    if (to.width !== width || to.height !== height) Object.assign(to, { width, height })
    // The shared canvas only grows, so that two sizes in a page do not resize it in every frame.
    if (this.#canvas.width < width) this.#canvas.width = width
    if (this.#canvas.height < height) this.#canvas.height = height
    gl.viewport(0, 0, width, height)

    const { letters, page, next = scene } = scene
    let mask: WebGLTexture | undefined
    if (letters) {
      mask = this.#letters.get(letters) ?? this.#texture(letters, false)
      this.#letters.set(letters, mask)
    }
    for (const [unit, texture] of [first.texture, second.texture, heat?.texture, mask].entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, texture ?? first.texture)
    }
    const canvas = { width, height }
    const numbers = {
      pixel: ratio,
      cell: scene.cell ?? 1,
      dissolve: scene.dissolve ?? 0,
      color: scene.color ?? 0,
      dim: scene.dim ?? 0,
      heat: scene.heat ?? 0,
      fade: scene.fade ?? 0,
      light: scene.light ?? 0,
      time: scene.time ?? 0,
      shade: scene.shade?.amount ?? 0,
      reach: scene.shade?.reach ?? 0,
      reveal: page?.reveal ?? 0,
      hasNext: scene.next ? 1 : 0,
      hasLetters: letters ? 1 : 0,
      hasPage: page ? 1 : 0,
    }
    for (const [name, value] of Object.entries(numbers)) {
      if (name.startsWith('has')) gl.uniform1i(this.#at(name), value)
      else gl.uniform1f(this.#at(name), value)
    }
    gl.uniform2f(this.#at('size'), width, height)
    const cropA = scene.crop ?? cover(first.size, canvas)
    const cropB = next.crop ?? cover(second.size, canvas)
    gl.uniform4f(this.#at('cropA'), cropA.x, cropA.y, cropA.width, cropA.height)
    gl.uniform4f(this.#at('cropB'), cropB.x, cropB.y, cropB.width, cropB.height)
    gl.uniform3fv(this.#at('tonesA'), scene.tones.flatMap(rgb))
    gl.uniform3fv(this.#at('tonesB'), next.tones.flatMap(rgb))
    gl.uniform3fv(this.#at('developA'), DEVELOP[scene.photo])
    gl.uniform3fv(this.#at('developB'), DEVELOP[next.photo])
    if (page) {
      const inPixels = page.to.map(([x, y]) => [x * ratio, y * ratio]) as unknown as Quad
      gl.uniformMatrix3fv(this.#at('toPage'), false, columns(invert(squareTo(inPixels))))
      const from = page.from ?? cornersOf(scene.photo)
      gl.uniformMatrix3fv(this.#at('toPhoto'), false, columns(squareTo(from)))
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const context = to.getContext('2d')!
    if (letters) context.clearRect(0, 0, width, height)
    context.drawImage(
      this.#canvas,
      0,
      this.#canvas.height - height,
      width,
      height,
      0,
      0,
      width,
      height,
    )
    return true
  }
}

/** Pixels of a canvas for each CSS pixel. Whole, so that the dots of the dither stay square. */
export const pixelRatio = () => Math.min(2, Math.max(1, Math.round(devicePixelRatio || 1)))

/** The outline of a page with its four corners, over what is drawn. `drawn` is how much of the line there is. */
export function outline(
  canvas: HTMLCanvasElement,
  quad: Quad,
  color: string,
  drawn = 1,
  alpha = 1,
) {
  if (drawn <= 0 || alpha <= 0) return
  const context = canvas.getContext('2d')!
  const ratio = pixelRatio()
  context.save()
  context.scale(ratio, ratio)
  context.globalAlpha = alpha
  context.strokeStyle = color
  context.lineWidth = 3
  context.lineJoin = context.lineCap = 'round'
  context.beginPath()
  context.moveTo(...quad[0])
  for (let side = 0; side < 4 && drawn * 4 > side; side++) {
    const part = Math.min(1, drawn * 4 - side)
    const [x0, y0] = quad[side]!
    const [x1, y1] = quad[(side + 1) % 4]!
    context.lineTo(x0 + (x1 - x0) * part, y0 + (y1 - y0) * part)
  }
  context.stroke()
  context.fillStyle = '#fff'
  for (const [corner, [x, y]] of quad.entries()) {
    if (drawn * 4 < corner) break
    context.beginPath()
    context.arc(x, y, 6.5, 0, 2 * Math.PI)
    context.fill()
    context.stroke()
  }
  context.restore()
}
