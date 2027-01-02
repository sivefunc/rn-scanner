// The hero's desk: wood and pages in squares of four pinks, seen by a camera that leans a little, and the glass of the
// bar and the buttons, which bends what is behind. A page that has been scanned is drawn sharp, in its own colors.
//
// It has a WebGL context of its own, and not the painter's: it draws in every frame, and straight to the page.
import { TONES } from '@/photos/catalog'
import type { Point } from '@/photos/catalog'
import { pixelRatio } from '@/photos/painter'
import { drawPapers, PAPER } from './papers'

export interface Sheet {
  /** Its center on the desk, and its turn in radians. */
  x: number
  y: number
  angle: number
  /** Which page it is, from 0 to 5. */
  paper: number
  /** How much of it has been scanned, from the top. */
  scanned: number
}
/** A rounded box of glass, in CSS pixels of the hero: its center, half its size and its radius. */
export interface Glass {
  x: number
  y: number
  halfWidth: number
  halfHeight: number
  radius: number
}
export const SHEETS = 6
const MOST_GLASS = 6

/** The camera: how much the desk is foreshortened, and how fast things get smaller with distance. */
const TILT = 0.86
const PERSPECTIVE = 0.00022
export function toScreen(x: number, y: number, width: number, height: number): Point {
  const scale = 1 - PERSPECTIVE * y
  return [width / 2 + x / scale, height / 2 + (y * TILT) / scale]
}
export function toDesk(x: number, y: number, width: number, height: number): Point {
  const fromMiddle = y - height / 2
  const onDesk = fromMiddle / (TILT + PERSPECTIVE * fromMiddle)
  return [(x - width / 2) * (1 - PERSPECTIVE * onDesk), onDesk]
}

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float ratio, cell, halfWidth, woodShape;
uniform sampler2D papers, wood;
uniform vec4 sheets[${SHEETS}];
uniform float scanned[${SHEETS}];
uniform vec4 glass[${MOST_GLASS}];
uniform float radius[${MOST_GLASS}];
uniform int glassCount;
uniform vec3 tones[4];
/** Where the sheets are: its corner and its size. The wood is dark outside, under the text. */
uniform vec4 zone;
out vec4 result;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
mat2 turn(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
/** Distance to a rounded box. */
float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
vec2 desk(vec2 p) {
  float fromMiddle = p.y - size.y * .5, y = fromMiddle / (${TILT} + ${PERSPECTIVE} * fromMiddle);
  return vec2((p.x - size.x * .5) * (1. - ${PERSPECTIVE} * y), y);
}
float woodAt(vec2 p) {
  vec2 covers = vec2(size.x, size.x / woodShape);
  if (covers.y < size.y) covers *= size.y / covers.y;
  float gray = dot(textureLod(wood, (p - (size - covers) * .5) / covers, 1.2).rgb, vec3(.3, .59, .11));
  vec2 z = (p - zone.xy) / zone.zw;
  float inside = zone.x > 1. ? smoothstep(-.42, .1, z.x) : smoothstep(-.1, .12, z.y);
  return pow(gray, 1.25) * .98 * mix(.12, 1., inside);
}
/** How bright the desk is at a point, without what has been scanned. 'noise_' makes the edge of the scan uneven. */
float brightness(vec2 p, float noise_) {
  vec2 q = desk(p);
  float light = woodAt(p);
  for (int i = 0; i < ${SHEETS}; i++) {
    vec2 b = vec2(halfWidth, halfWidth * ${PAPER.height / PAPER.width});
    vec2 d = turn(sheets[i].z) * (q - sheets[i].xy);
    float front = clamp(d.y / b.y * .5 + .5, 0., 1.) * .86 + .14 * noise_;
    if (scanned[i] >= .999 || scanned[i] > front) continue;
    light *= 1. - .8 * (1. - smoothstep(-10., 22., box(turn(sheets[i].z) * (q - sheets[i].xy - vec2(-9., 13.)), b, 4.)));
    if (abs(d.x) < b.x && abs(d.y) < b.y) {
      vec2 at = (vec2(mod(sheets[i].w, 3.), floor(sheets[i].w / 3.)) + d / b * .5 + .5) / vec2(3., 2.);
      light = pow(dot(textureLod(papers, at, 2.6).rgb, vec3(.3, .59, .11)), 1.5);
    }
  }
  return light;
}
/** The sharp part of a page that is being scanned, or has been. Its alpha is 0 elsewhere. */
vec4 sharp(vec2 p, float noise_) {
  vec2 q = desk(p);
  vec4 color = vec4(0.);
  for (int i = 0; i < ${SHEETS}; i++) {
    vec2 b = vec2(halfWidth, halfWidth * ${PAPER.height / PAPER.width});
    vec2 d = turn(sheets[i].z) * (q - sheets[i].xy);
    float front = clamp(d.y / b.y * .5 + .5, 0., 1.) * .86 + .14 * noise_;
    if (!(scanned[i] >= .999 || scanned[i] > front) || abs(d.x) >= b.x || abs(d.y) >= b.y) continue;
    // A page that is all scanned is on its way to the tray: the desk is seen in its place.
    if (scanned[i] >= 1.) continue;
    vec2 at = (vec2(mod(sheets[i].w, 3.), floor(sheets[i].w / 3.)) + d / b * .5 + .5) / vec2(3., 2.);
    color = vec4(texture(papers, at).rgb * (scanned[i] - front < .05 ? 1.25 : 1.), 1.);
  }
  return color;
}
vec3 scene(vec2 p) {
  vec2 index = floor(p / cell), center = (index + .5) * cell;
  float noise_ = .02 + .96 * hash(index);
  vec4 page = sharp(p, noise_);
  if (page.a > .5) return page.rgb;
  // Ordered dithering, with points of two pixels.
  float level = clamp(brightness(center, noise_), 0., 1.) * 3., whole = floor(level);
  float part = floor((level - whole) * 4. + .5) / 4.;
  ivec2 m = ivec2(mod(floor(p / 2.), 2.));
  float threshold = m.x == m.y ? (m.x == 0 ? .125 : .375) : (m.x == 0 ? .875 : .625);
  return tones[int(min(3., whole + (part > threshold ? 1. : 0.)))];
}
void main() {
  vec2 p = gl_FragCoord.xy / ratio;
  p.y = size.y - p.y;
  for (int i = 0; i < glassCount; i++) {
    vec2 b = glass[i].zw, q = p - glass[i].xy;
    float r = radius[i], d = box(q, b, r);
    if (d >= 0.) continue;
    // The edge of the glass is round: it bends what is behind, more at the border, and the colors a little apart.
    const float e = .75;
    vec2 n = normalize(vec2(box(q + vec2(e, 0.), b, r) - box(q - vec2(e, 0.), b, r),
                            box(q + vec2(0., e), b, r) - box(q - vec2(0., e), b, r)) + 1e-5);
    float t = clamp(1. + d / min(b.y * .9, 20.), 0., 1.), bend = t * t * t * 26.;
    vec2 s = p - n * bend;
    vec3 color = vec3(scene(s - n * bend * .12).r, scene(s).g, scene(s + n * bend * .12).b);
    color = mix(color, vec3(1.), .72);
    float facing = dot(n, normalize(vec2(-.6, -.8)));
    color = mix(color, vec3(1.), smoothstep(-2.6, -.6, d) * (.35 + .65 * pow(abs(facing), 1.6)));
    color += .22 * pow(t, 5.) * max(facing, 0.);
    result = vec4(color * (1. - .12 * pow(t, 4.) * max(-facing, 0.)), 1.);
    return;
  }
  result = vec4(scene(p), 1.);
}`

export interface View {
  width: number
  height: number
  /** Half the width of a page on the desk. */
  halfWidth: number
  zone: readonly [x: number, y: number, width: number, height: number]
  sheets: readonly Sheet[]
  glass: readonly Glass[]
  isSmall: boolean
}
export class Desk {
  readonly papers = drawPapers()
  readonly #canvas: HTMLCanvasElement
  readonly #gl: WebGL2RenderingContext
  readonly #at: (name: string) => WebGLUniformLocation | null

  /** Undefined without WebGL2. */
  static create(canvas: HTMLCanvasElement, wood: HTMLImageElement): Desk | undefined {
    const gl = canvas.getContext('webgl2', { antialias: false })
    return gl ? new Desk(canvas, gl, wood) : undefined
  }
  private constructor(
    canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    wood: HTMLImageElement,
  ) {
    this.#canvas = canvas
    this.#gl = gl
    const program = gl.createProgram()
    const vertex = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0., 1.); }`
    for (const [type, code] of [
      [gl.VERTEX_SHADER, vertex],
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
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    const known = new Map<string, WebGLUniformLocation | null>()
    this.#at = (name) => {
      if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name))
      return known.get(name)!
    }

    // The six pages in one texture, in two rows of three.
    const atlas = document.createElement('canvas')
    atlas.width = PAPER.width * 3
    atlas.height = PAPER.height * 2
    const context = atlas.getContext('2d')!
    for (const [i, paper] of this.papers.entries()) {
      context.drawImage(paper, (i % 3) * PAPER.width, Math.floor(i / 3) * PAPER.height)
    }
    for (const [unit, [name, source]] of Object.entries({ papers: atlas, wood }).entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
        gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
      }
      gl.uniform1i(this.#at(name), unit)
    }
    gl.uniform1f(this.#at('woodShape'), wood.naturalWidth / wood.naturalHeight)
    const [dark, flat] = TONES.pink
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    gl.uniform3fv(this.#at('tones'), [dark, flat, '#ff9fd0', '#ffffff'].flatMap(rgb))
  }

  /** Gives the context back at once: a browser allows few, and takes away the oldest one when there are more. */
  release() {
    this.#gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  draw({ width, height, halfWidth, zone, sheets, glass, isSmall }: View) {
    const gl = this.#gl
    const ratio = pixelRatio()
    const pixels = { width: Math.round(width * ratio), height: Math.round(height * ratio) }
    if (this.#canvas.width !== pixels.width || this.#canvas.height !== pixels.height) {
      Object.assign(this.#canvas, pixels)
    }
    gl.viewport(0, 0, pixels.width, pixels.height)
    gl.uniform2f(this.#at('size'), width, height)
    gl.uniform1f(this.#at('ratio'), ratio)
    gl.uniform1f(this.#at('cell'), isSmall ? 4 : 5)
    gl.uniform1f(this.#at('halfWidth'), halfWidth)
    gl.uniform4f(this.#at('zone'), ...zone)
    gl.uniform4fv(
      this.#at('sheets'),
      sheets.flatMap(({ x, y, angle, paper }) => [x, y, angle, paper]),
    )
    gl.uniform1fv(
      this.#at('scanned'),
      sheets.map(({ scanned }) => scanned),
    )
    const shown = glass.slice(0, MOST_GLASS)
    gl.uniform1i(this.#at('glassCount'), shown.length)
    if (shown.length > 0) {
      const boxes = shown.flatMap((g) => [g.x, g.y, g.halfWidth, g.halfHeight])
      gl.uniform4fv(this.#at('glass'), boxes)
      gl.uniform1fv(
        this.#at('radius'),
        shown.map((g) => g.radius),
      )
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}
