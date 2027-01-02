import { notFound } from 'next/navigation'
import { markdownOf, source } from '@/lib/source'

// Every page as Markdown: `/md/docs/guidance.md`. A route of Next cannot be next to the page, as `/docs/guidance.md`:
// `scripts/finish.ts` moves the files there.
export const revalidate = false
export async function GET(_: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const path = `/${((await params).slug ?? []).join('/')}`
  const page = source.getPages().find(({ url }) => `${url}.md` === path)
  if (!page) notFound()
  return new Response(await markdownOf(page))
}
export const generateStaticParams = () =>
  source.getPages().map(({ url }) => ({ slug: `${url.slice(1)}.md`.split('/') }))
