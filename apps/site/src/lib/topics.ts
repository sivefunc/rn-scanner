// The docs' topics: the folders of `content/docs`, each with its color and its pages.
import type { Node } from 'fumadocs-core/page-tree'
import { type Hue, type Photo, TEXTURES } from '@/photos/catalog'
import { type DocsPage, source } from './source'

const HUES: Record<string, Hue> = {
  start: 'pink',
  scan: 'green',
  'build-your-own': 'violet',
  web: 'blue',
  iphone: 'ink',
  models: 'orange',
  'how-it-works': 'pink',
  'in-production': 'blue',
  reference: 'ink',
  api: 'violet',
}
export interface Link {
  url: string
  title: string
}
export interface Topic {
  id: string
  title: string
  hue: Hue
  /** Most topics have one section without a title. The API has one for each kind of export. */
  sections: { title?: string; pages: Link[] }[]
}

/** The topic of a page: its first folder. `(scan)/guidance.mdx` is of `scan`. */
const topicOf = (page: DocsPage) => page.path.split('/')[0]!.replace(/[()]/g, '')
export function hueOf(page: DocsPage): Hue {
  const hue = HUES[topicOf(page)]
  if (!hue) throw new Error(`no color for the topic of ${page.path}`)
  return hue
}

const byUrl = new Map(source.getPages().map((page) => [page.url, page]))
const linksIn = (nodes: readonly Node[]): Link[] =>
  nodes.flatMap((node) => {
    if (node.type === 'page') return [{ url: node.url, title: byUrl.get(node.url)!.data.title }]
    if (node.type === 'folder')
      return linksIn(node.index ? [node.index, ...node.children] : node.children)
    return []
  })
/** Every topic in the order of the sidebar. */
export const TOPICS: readonly Topic[] = source.getPageTree().children.flatMap((node) => {
  if (node.type !== 'folder') return []
  const first = byUrl.get(linksIn([node])[0]!.url)!
  const folders = node.children.filter((child) => child.type === 'folder')
  const sections =
    folders.length > 0
      ? folders.map((folder) => ({ title: String(folder.name), pages: linksIn([folder]) }))
      : [{ pages: linksIn([node]) }]
  return [{ id: topicOf(first), title: String(node.name), hue: hueOf(first), sections }]
})

const ORDER = TOPICS.flatMap(({ sections }) => sections.flatMap(({ pages }) => pages))
/** The pages before and after one. */
export function neighborsOf({ url }: DocsPage): { previous?: Link; next?: Link } {
  const at = ORDER.findIndex((page) => page.url === url)
  return { previous: ORDER[at - 1], next: ORDER[at + 1] }
}
/** Three photos for a page's title, other than those of the page next to it. */
export function photosOf({ url }: DocsPage): Photo[] {
  const at = ORDER.findIndex((page) => page.url === url)
  return [0, 1, 2].map((i) => TEXTURES[(at * 4 + i * 2) % TEXTURES.length]!)
}
