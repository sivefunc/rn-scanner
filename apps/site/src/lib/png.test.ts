import { expect, test } from 'bun:test'
import { inflateSync } from 'node:zlib'
import { encodePng } from './png'

test('writes each dot as a square of its color', () => {
  const png = encodePng(new Uint8Array([0, 1, 2, 0]), 2, 2, ['#102030', '#ffffff', '#d9127a'], 3)
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([6, 6])
  const palette = png.indexOf('PLTE') + 4
  expect(png.subarray(palette, palette + 9).toString('hex')).toBe('102030ffffffd9127a')
  const data = png.indexOf('IDAT')
  const pixels = inflateSync(png.subarray(data + 4, data + 4 + png.readUInt32BE(data - 4)))
  const row = (y: number) => [...pixels.subarray(y * 7 + 1, y * 7 + 7)]
  expect(row(2)).toEqual([0, 0, 0, 1, 1, 1])
  expect(row(3)).toEqual([2, 2, 2, 0, 0, 0])
})
