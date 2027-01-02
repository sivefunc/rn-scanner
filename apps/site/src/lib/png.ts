import { crc32, deflateSync } from 'node:zlib'

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}

/**
 * A PNG of few colors. `indexes` has the color of each dot, row by row, and a dot is a square of `scale` pixels.
 * https://www.w3.org/TR/png-3/
 */
export function encodePng(
  indexes: Uint8Array,
  columns: number,
  rows: number,
  colors: readonly string[],
  scale: number,
): Buffer {
  const [width, height] = [columns * scale, rows * scale]
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // 8 bits for each pixel, which are the number of a color of the palette.
  header.set([8, 3, 0, 0, 0], 8)
  // Every row starts with the number of its filter: 0, none.
  const pixels = new Uint8Array((width + 1) * height)
  for (let y = 0; y < height; y++) {
    const from = Math.floor(y / scale) * columns
    for (let x = 0; x < width; x++) {
      pixels[y * (width + 1) + 1 + x] = indexes[from + Math.floor(x / scale)]!
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('PLTE', Buffer.from(colors.map((color) => color.slice(1)).join(''), 'hex')),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ])
}
