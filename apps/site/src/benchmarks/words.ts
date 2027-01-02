// What the pages say about each model, and the sentences made from the results.
import {
  intervalOf,
  type Model,
  type ModelId,
  MODELS,
  type PictureSet,
  placesOf,
  ranked,
  scoreOf,
} from '@/lib/benchmarks'

/** When to use each model: in a few words for the table, and in a sentence for its page. */
export const USE: Record<ModelId, { short: string; long: string }> = {
  'docaligner-fastvit-t8': {
    short: 'The default. Live on a budget phone',
    long: 'The default. It runs live on a budget phone, and almost never sees a page where there is none.',
  },
  'docaligner-lcnet100': {
    short: 'More large pages, smallest file',
    long: 'It finds more pages than the default, mostly large ones, and its file is the smallest. It is a little slower.',
  },
  'docaligner-fastvit-sa24': {
    short: 'For photos already taken',
    long: 'The most accurate, and the heaviest: too much for live video on a budget phone, good for photos already taken.',
  },
  'makeacopy-docquad': {
    short: 'Pages that fill or leave the picture',
    long: 'The one for pages that fill the picture or leave it. It also sees pages where there are none.',
  },
  'docaligner-lcnet050': {
    short: 'The fastest, and the least accurate',
    long: 'The fastest by far, and the least accurate.',
  },
}

const ORDINALS = ['The best', 'Second', 'Third', 'Fourth']
/** "Second of 5", or "The last of 5". `place` starts at 1. */
export const placeIn = (place: number, of: number) =>
  `${place === of ? 'The last' : ORDINALS[place - 1]} of ${of}`
/** The place of a model in a set, or the places it shares. */
export function placeInSet(model: Model, set: PictureSet): string {
  const [first, last] = placesOf(model, set)
  return first === last
    ? placeIn(first, MODELS.length)
    : `Tied for places ${first} to ${last} of ${MODELS.length}`
}
const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
/** Which models the pictures of a set cannot tell apart. */
export function tiesIn(set: PictureSet): string {
  const groups = Map.groupBy(ranked(set), (model) => placesOf(model, set).join())
  const ties = [...groups.values()].filter((models) => models.length > 1)
  if (ties.length === 0) return ''
  const names = ties.map((models) => listed(models.map(({ name }) => name)))
  return `Tied, because their intervals overlap: ${names.join('; ')}.`
}

/** A score for a tip: the count, and its interval. */
export function scoreTip(model: Model, set: PictureSet): string {
  const [low, high] = intervalOf(scoreOf(model, set))
  return [
    `${model.name}: ${scoreOf(model, set).join(' of ')}`,
    `95 % interval: ${low.toFixed(0)} to ${high.toFixed(0)} %`,
  ].join('\n')
}
