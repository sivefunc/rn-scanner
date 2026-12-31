/// <reference types="bun" />
import { expect, test } from 'bun:test'
import { focusAgain } from './focus.web'

/** A track that notes the focus modes asked of it, and refuses `refused`. */
function fakeTrack(refused?: string) {
  const asked: string[] = []
  const applyConstraints = async ({ advanced }: { advanced: { focusMode: string }[] }) => {
    const mode = advanced[0]?.focusMode ?? ''
    asked.push(mode)
    if (mode === refused) throw new Error('refused')
  }
  return { asked, track: { applyConstraints } as unknown as MediaStreamTrack }
}

test('the lens is held and then given back to the autofocus', async () => {
  const { asked, track } = fakeTrack()
  await focusAgain(track, 1)
  expect(asked).toEqual(['manual', 'continuous'])
})

test('the lens never stays held, also when holding it failed', async () => {
  const { asked, track } = fakeTrack('manual')
  await expect(focusAgain(track, 1)).rejects.toThrow('refused')
  expect(asked).toEqual(['manual', 'continuous'])
})
