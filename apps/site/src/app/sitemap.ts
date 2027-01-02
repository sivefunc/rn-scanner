import type { MetadataRoute } from 'next'
import { PAGES } from '@/lib/pages'
import { SITE } from '@/lib/source'

export const dynamic = 'force-static'
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map(({ url }) => ({ url: `${SITE}${url === '/' ? '' : url}` }))
}
