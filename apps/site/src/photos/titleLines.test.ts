import { describe, expect, test } from 'bun:test'
import { layout } from './titleLines'

/** As if every letter were half as wide as the title is tall. */
const width = (line: string) => line.length / 2

describe('layout of a title', () => {
  test('a short one is one line of the largest size', () => {
    expect(layout('Guidance', 1000, 200, width)).toEqual({ lines: ['Guidance'], size: 200 })
  })
  test('a long one takes more lines to be larger, as even as they can be', () => {
    const { lines, size } = layout('First download and offline', 500, 200, width)
    expect(lines).toEqual(['First', 'download', 'and offline'])
    expect(size).toBeCloseTo(500 / width('and offline'))
  })
  test('a name of code breaks at its capitals and underscores, and loses no letter', () => {
    const { lines } = layout('DocumentScannerViewProps', 500, 132, width)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe('DocumentScannerViewProps')
    expect(layout('QUALITY_PRESETS', 300, 132, width).lines).toEqual(['QUALITY_', 'PRESETS'])
  })
  test('one long word stays whole and gets smaller', () => {
    expect(layout('Troubleshooting', 300, 200, width)).toEqual({
      lines: ['Troubleshooting'],
      size: 40,
    })
  })
})
