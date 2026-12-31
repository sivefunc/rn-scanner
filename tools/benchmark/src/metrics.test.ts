import { describe, expect, test } from 'bun:test'
import {
  aggregate,
  byPlace,
  clipConvex,
  cornerErrorByPlacePct,
  cornerErrorPct,
  type FrameScore,
  jaccardSmartDoc,
  percentile,
  polygonArea,
  type Quad4,
} from './metrics'

/** A docW x docH page seen with perspective in a 1920x1080 frame, corners TL, TR, BR, BL. */
const GT: Quad4 = [
  { x: 700, y: 200 },
  { x: 1180, y: 190 },
  { x: 1250, y: 870 },
  { x: 690, y: 890 },
]

const rect = (x: number, y: number, w: number, h: number): Quad4 => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

describe('jaccardSmartDoc', () => {
  test('a perfect prediction gives 1', () => {
    expect(jaccardSmartDoc(GT, GT, 100, 141)).toBeCloseTo(1, 9)
  })

  test('the ground truth shifted by half the document width gives 1/3', () => {
    // An axis-aligned GT of the document's own size: the homography is the identity.
    const gt = rect(0, 0, 100, 141)
    expect(jaccardSmartDoc(rect(50, 0, 100, 141), gt, 100, 141)).toBeCloseTo(1 / 3, 9)
  })

  test('a prediction twice the size of the ground truth, centered, gives 0.25', () => {
    const gt = rect(100, 100, 100, 141)
    const pred = rect(50, 29.5, 200, 282)
    expect(jaccardSmartDoc(pred, gt, 100, 141)).toBeCloseTo(0.25, 9)
  })

  // The homography of this annotation sends the image's (0, 0) to infinity (h22 = 0 in image
  // coordinates), which a homography solved with h22 = 1 cannot represent.
  test('an annotation whose horizon passes through the image origin: a perfect prediction gives 1', () => {
    const gt: Quad4 = [
      { x: 8, y: 8 },
      { x: 16, y: 8 },
      { x: 16, y: 16 },
      { x: 8, y: 12 },
    ]
    expect(jaccardSmartDoc(gt, gt, 1, 1)).toBeCloseTo(1, 9)
  })

  test('no prediction gives 0', () => {
    expect(jaccardSmartDoc(null, GT, 100, 141)).toBe(0)
  })

  test("a page turned so its TL is at the image's top right: an identical prediction gives 1", () => {
    // The page turned 90 degrees clockwise: its own TL is the image's top-right corner.
    const turned: Quad4 = [
      { x: 900, y: 100 },
      { x: 900, y: 241 },
      { x: 800, y: 241 },
      { x: 800, y: 100 },
    ]
    expect(jaccardSmartDoc(turned, turned, 141, 100)).toBeCloseTo(1, 9)
    // The same polygon listed from another corner covers the same area.
    const relisted: Quad4 = [turned[3], turned[0], turned[1], turned[2]]
    expect(jaccardSmartDoc(relisted, turned, 141, 100)).toBeCloseTo(1, 9)
  })
})

test('cornerErrorPct: off by (3, 4) px at every corner of a 300x400 image is 1%', () => {
  const gt = rect(50, 50, 100, 200)
  const pred = gt.map((p) => ({ x: p.x + 3, y: p.y + 4 })) as unknown as Quad4
  expect(cornerErrorPct(pred, gt, 300, 400)).toBeCloseTo(1, 9)
})

test('cornerErrorPct pairs corners by place: the same quad named from another corner is 0', () => {
  const gt = rect(50, 50, 100, 200)
  // A page turned a quarter turn: the detector's TL is the page's BL.
  const pred: Quad4 = [gt[3], gt[0], gt[1], gt[2]]
  expect(cornerErrorPct(pred, gt, 300, 400)).toBeCloseTo(0, 9)
})

describe('cornerErrorByPlacePct', () => {
  test('corners named by place match the annotation, whichever corner the page starts at', () => {
    // The same page upside down: its own TL is the image's bottom right.
    const upsideDown: Quad4 = [GT[2], GT[3], GT[0], GT[1]]
    expect(byPlace(upsideDown)).toEqual(GT)
    expect(cornerErrorByPlacePct(GT, upsideDown, 1920, 1080)).toBeCloseTo(0, 9)
  })

  // model:check's smoke must fail a manifest that reads the corners one place off; the
  // corner error of the benchmark (`cornerErrorPct`) calls that a perfect prediction.
  test('corners named one place off are far from the annotation', () => {
    const turned: Quad4 = [GT[1], GT[2], GT[3], GT[0]]
    expect(cornerErrorPct(turned, GT, 1920, 1080)).toBeCloseTo(0, 9)
    expect(cornerErrorByPlacePct(turned, GT, 1920, 1080)).toBeGreaterThan(20)
  })
})

test('percentile: infinite values stay infinite, not NaN', () => {
  const inf = Number.POSITIVE_INFINITY
  expect(percentile([inf, 1, 2, inf], 50)).toBe(inf)
  expect(percentile([inf, inf, 1], 50)).toBe(inf)
  expect(percentile([inf, inf], 50)).toBe(inf)
  expect(percentile([inf, 1, 2], 50)).toBe(2)
})

test('clipConvex: two unit squares offset by 0.5 overlap by 0.25', () => {
  const a = rect(0, 0, 1, 1)
  const b = rect(0.5, 0.5, 1, 1)
  expect(polygonArea(clipConvex(a, b))).toBeCloseTo(0.25, 12)
  // Either winding of the clip polygon.
  expect(polygonArea(clipConvex(a, [...b].reverse()))).toBeCloseTo(0.25, 12)
})

test('aggregate: a frame without a quad counts, with JI 0', () => {
  const rows: FrameScore[] = [
    { background: 'background01', hasDocument: true, found: true, ji: 0.9, cornerErrPct: 1 },
    { background: 'background01', hasDocument: true, found: false, ji: 0, cornerErrPct: null },
    { background: 'background02', hasDocument: true, found: true, ji: 0.8, cornerErrPct: 2 },
  ]
  const s = aggregate(rows)
  expect(s.frames).toBe(3)
  expect(s.found).toBe(2)
  expect(s.meanJI).toBeCloseTo(1.7 / 3, 12)
  expect(s.meanJIByBackground.background01).toBeCloseTo(0.45, 12)
  expect(s.cornerErrPct.p50).toBeCloseTo(1.5, 12)
  expect(s.falsePositiveRate).toBeNull()
})
