// Every page of the site, for the search engines and for its image: the address, the title, a photo and a color.
import type { Metadata } from 'next'
import { MODELS } from '@/lib/benchmarks'
import type { Hue, Photo } from '@/photos/catalog'
import { source } from './source'
import { hueOf, photosOf } from './topics'

interface SitePage {
  url: string
  title: string
  photo: Photo
  hue: Hue
}
export const PAGES: readonly SitePage[] = [
  { url: '/', title: 'A document scanner for React Native', photo: 'files', hue: 'pink' },
  ...source.getPages().map((page) => ({
    url: page.url,
    title: page.data.title,
    photo: photosOf(page)[0]!,
    hue: hueOf(page),
  })),
  { url: '/benchmarks', title: 'Benchmarks', photo: 'files', hue: 'blue' },
  ...MODELS.map(({ id, name, hue }) => ({
    url: `/benchmarks/${id}`,
    title: name,
    photo: 'punch-card' as const,
    hue,
  })),
  { url: '/benchmarks/phone', title: 'On the phone', photo: 'punch-card', hue: 'pink' },
  { url: '/benchmarks/numbers', title: 'Every number', photo: 'files', hue: 'violet' },
  { url: '/benchmarks/method', title: 'How it is measured', photo: 'clipboard', hue: 'green' },
]

/** What goes in the head of a page. Its address is one, also for who arrives by another. */
export function metadataOf(url: string, title: string, description?: string): Metadata {
  if (!PAGES.some((page) => page.url === url)) throw new Error(`${url} is not in PAGES`)
  const image = { url: `/og${url === '/' ? '/home' : url}.png`, width: 1200, height: 630 }
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: 'react-native-scanner',
      type: 'website',
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}
