/// <reference types="bun" />
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { keepsFrame, photoBeyond, photoSettings, takePhoto, videoSize } from './photo.web'

const SENSOR = { imageWidth: { min: 320, max: 4080 }, imageHeight: { min: 240, max: 3060 } }
const SENSOR_PHOTO = { width: 30000, height: 40000 }
const DOCUMENT = { width: 1944, height: 2592 }
const FRAME = { width: 960, height: 1280 }
const track = {} as MediaStreamTrack

/** What the fake camera does with a photo asked of it; `asked` is the last request. */
let camera: () => Promise<{ width: number; height: number }>
let asked: PhotoSettings | undefined
let capabilities: () => Promise<PhotoCapabilities> = async () => SENSOR
let closed = 0
class FakeImageCapture {
  getPhotoCapabilities = () => capabilities()
  takePhoto(settings: PhotoSettings) {
    asked = settings
    return camera()
  }
}
const fakes = {
  ImageCapture: FakeImageCapture,
  // The fake file is its own size.
  createImageBitmap: async (file: object) => ({ ...file, close: () => closed++ }),
}
const saved = {
  warn: console.warn,
  ...Object.fromEntries(Object.keys(fakes).map((k) => [k, Reflect.get(globalThis, k)])),
}
beforeAll(() => {
  Object.assign(globalThis, fakes)
  console.warn = () => {}
})
afterAll(() => {
  const { warn, ...globals } = saved
  console.warn = warn
  Object.assign(globalThis, globals)
})

test('the size asked for lies on its side, as the sensor, within what the camera has', () => {
  expect(photoSettings(DOCUMENT, SENSOR)).toEqual({ imageWidth: 2592, imageHeight: 1944 })
  const largest = photoSettings(SENSOR_PHOTO, SENSOR)
  expect(largest).toEqual({ imageWidth: 4080, imageHeight: 3060 })
  // A camera that does not say what it has.
  expect(photoSettings(DOCUMENT, {})).toEqual({ imageWidth: 2592, imageHeight: 1944 })
})

test('a photo larger than the frame is used', async () => {
  camera = async () => DOCUMENT
  const photo = await photoBeyond(FRAME, track, DOCUMENT)
  expect(photo?.image).toMatchObject(DOCUMENT)
  expect(asked).toEqual({ imageWidth: 2592, imageHeight: 1944 })
})

test('a camera that does not tell its sizes is asked all the same', async () => {
  camera = async () => DOCUMENT
  capabilities = () => Promise.reject(new Error('Not supported'))
  expect((await photoBeyond(FRAME, track, DOCUMENT))?.image).toMatchObject(DOCUMENT)
  expect(asked).toEqual({ imageWidth: 2592, imageHeight: 1944 })
  capabilities = async () => SENSOR
})

test('the frame is kept when it is large enough for what was asked', () => {
  const page = { width: 1440, height: 1920 }
  const small = { width: 900, height: 1200 }
  // The default: a frame of 1440x1920 is enough for a page, 960x1280 is not.
  expect(keepsFrame(page, DOCUMENT, {})).toBe(true)
  expect(keepsFrame(FRAME, DOCUMENT, {})).toBe(false)
  // A size asked for by the app is met, by the frame or by a photo.
  expect(keepsFrame(page, SENSOR_PHOTO, { photoSize: 'max' })).toBe(false)
  expect(keepsFrame(FRAME, small, { photoSize: small })).toBe(true)
  expect(keepsFrame(page, DOCUMENT, { webSource: 'photo' })).toBe(false)
  expect(keepsFrame({ width: 3840, height: 2160 }, DOCUMENT, { webSource: 'photo' })).toBe(true)
  expect(keepsFrame(FRAME, SENSOR_PHOTO, { webSource: 'video', photoSize: 'max' })).toBe(true)
})

test('the video asked for is large only when a capture keeps its frame', () => {
  const small = { width: 1280, height: 960 }
  const large = { width: 1920, height: 1440 }
  const { navigator } = globalThis
  const browser = (vendor: string) =>
    Reflect.defineProperty(globalThis, 'navigator', { value: { vendor }, configurable: true })
  try {
    browser('Google Inc.')
    expect(videoSize()).toEqual(large)
    expect(videoSize({ photoSize: 'max' })).toEqual(small)
    expect(videoSize({ webSource: 'photo' })).toEqual(small)
    const asked = { width: 1200, height: 1600 }
    expect(videoSize({ webSource: 'video', photoSize: asked })).toEqual({
      width: 1600,
      height: 1200,
    })
    browser('Apple Computer, Inc.')
    expect(videoSize()).toEqual(small)
    expect(videoSize({ webSource: 'video' })).toEqual(large)
    // A browser that takes no photos keeps the frame whatever is asked.
    Reflect.deleteProperty(globalThis, 'ImageCapture')
    expect(videoSize({ webSource: 'photo' })).toEqual(large)
    // A server that renders the view: neither photos nor a browser to ask.
    Reflect.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true })
    expect(videoSize()).toEqual(large)
  } finally {
    Reflect.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true })
    Object.assign(globalThis, { ImageCapture: FakeImageCapture })
  }
})

test('no photo, or one no larger than the frame, leaves the frame', async () => {
  camera = async () => ({ width: 240, height: 320 })
  closed = 0
  expect(await photoBeyond(FRAME, track, DOCUMENT)).toBeNull()
  expect(closed).toBe(1)
  camera = () => Promise.reject(new Error('the camera is busy'))
  expect(await photoBeyond(FRAME, track, DOCUMENT)).toBeNull()
})

test('a camera that never answers does not hold the capture', async () => {
  camera = () => new Promise(() => {})
  await expect(takePhoto(track, DOCUMENT, 5)).rejects.toThrow('no photo in 5 ms')
})

test('no photo is taken once nobody waits for it', async () => {
  asked = undefined
  let tell = (_: PhotoCapabilities) => {}
  capabilities = () => new Promise((resolve) => (tell = resolve))
  await expect(takePhoto(track, DOCUMENT, 5)).rejects.toThrow('no photo in 5 ms')
  tell(SENSOR)
  await Bun.sleep(1)
  expect(asked).toBeUndefined()
  capabilities = async () => SENSOR
})
