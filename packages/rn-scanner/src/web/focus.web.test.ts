/// <reference types="bun" />
import { expect, test } from 'bun:test'
import { focusAgain } from './focus.web'

/** A track of a camera with these focus modes: notes the ones asked of it, and refuses `refused`. */
function fakeTrack(focusMode: string[] | undefined, refused?: string) {
  const asked: string[] = []
  const track = {
    getCapabilities: () => ({ focusMode }),
    applyConstraints: async ({ advanced }: { advanced: { focusMode: string }[] }) => {
      const mode = advanced[0]?.focusMode ?? ''
      asked.push(mode)
      if (mode === refused) throw new Error('refused')
    },
  }
  return { asked, track: track as unknown as MediaStreamTrack }
}
const BOTH = ['manual', 'single-shot', 'continuous']

test('the lens is held and then given back to the autofocus', async () => {
  const { asked, track } = fakeTrack(BOTH)
  expect(await focusAgain(track, 1)).toBe(true)
  expect(asked).toEqual(['manual', 'continuous'])
})

test('the lens is given back also when holding it failed', async () => {
  const { asked, track } = fakeTrack(BOTH, 'manual')
  await expect(focusAgain(track, 1)).rejects.toThrow('refused')
  expect(asked).toEqual(['manual', 'continuous'])
})

test('a camera that refuses to take the lens back is told', async () => {
  const { asked, track } = fakeTrack(BOTH, 'continuous')
  await expect(focusAgain(track, 1)).rejects.toThrow('refused')
  expect(asked).toEqual(['manual', 'continuous'])
})

test('a lens that could not be given back is not held', async () => {
  for (const modes of [['manual'], ['continuous'], [], undefined]) {
    const { asked, track } = fakeTrack(modes)
    expect(await focusAgain(track, 1)).toBe(false)
    expect(asked).toEqual([])
  }
})
