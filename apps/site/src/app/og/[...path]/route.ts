import { notFound } from 'next/navigation'
import { PAGES } from '@/lib/pages'
import { socialImage } from '@/lib/socialImage'

/** `/docs/guidance` has its image at `/og/docs/guidance.png`. */
const fileOf = (url: string) => `${url === '/' ? 'home' : url.slice(1)}.png`

export const dynamic = 'force-static'
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const file = (await params).path.join('/')
  const page = PAGES.find(({ url }) => fileOf(url) === file)
  if (!page) notFound()
  return socialImage(page.title, page.photo, page.hue)
}
export const generateStaticParams = () => PAGES.map(({ url }) => ({ path: fileOf(url).split('/') }))
