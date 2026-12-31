/// <reference types="bun" />
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { photoBeyond, photoSettings, takePhoto } from './photo.web'

const SENSOR = { imageWidth: { min: 320, max: 4080 }, imageHeight: { min: 240, max: 3060 } }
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
  const largest = photoSettings({ width: 30000, height: 40000 }, SENSOR)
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

test('no photo is taken for a size the frame already has', async () => {
  camera = async () => DOCUMENT
  asked = undefined
  expect(await photoBeyond(FRAME, track, { width: 900, height: 1200 })).toBeNull()
  expect(await photoBeyond({ width: 3840, height: 2160 }, track, DOCUMENT)).toBeNull()
  expect(asked).toBeUndefined()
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
