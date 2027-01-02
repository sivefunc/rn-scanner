import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CopyPage } from '@/components/CopyButton'
import { Frame } from '@/components/Frame'
import { mdxComponents } from '@/components/mdx'
import { Title } from '@/components/Title'
import { Toc } from '@/components/Toc'
import { markdownUrl, source } from '@/lib/source'
import { hueOf, neighborsOf, photosOf, TOPICS } from '@/lib/topics'

const REPOSITORY = 'https://github.com/sivefunc/rn-scanner/blob/main'
/** Pages made from a file of the repository when the site is built, and that file. */
const MADE_FROM: Record<string, string> = {
  '/docs/changelog': 'CHANGELOG.md',
  '/docs/adding-a-model': 'docs/ADDING-A-MODEL.md',
  '/docs/other-scanners': 'docs/PROVIDERS.md',
}

interface Props {
  params: Promise<{ slug?: string[] }>
}
async function pageOf({ params }: Props) {
  const page = source.getPage((await params).slug)
  if (!page) notFound()
  return page
}

export default async function DocsPage(props: Props) {
  const page = await pageOf(props)
  const { body: Body, toc } = await page.data.load()
  const hue = hueOf(page)
  const isApi = page.url.startsWith('/docs/api/')
  const { previous, next } = neighborsOf(page)
  const file = MADE_FROM[page.url] ?? (isApi ? undefined : `apps/site/content/docs/${page.path}`)
  return (
    <Frame hue={hue} topics={TOPICS} here={page.url}>
      <main className="docs">
        <header className="page-head">
          <Title
            text={page.data.title}
            photos={photosOf(page)}
            hues={[hue]}
            largest={isApi ? 132 : undefined}
          />
          {/* A page of the API starts with its whole doc comment. */}
          {!isApi && <p>{page.data.description}</p>}
        </header>
        <article className="prose">
          <Body components={mdxComponents} />
        </article>
        <nav className="neighbors" aria-label="Pages around this one">
          {previous ? (
            <a href={previous.url}>
              <span>Previous</span>
              <b>{previous.title}</b>
            </a>
          ) : (
            <i />
          )}
          {next && (
            <a href={next.url}>
              <span>Next</span>
              <b>{next.title}</b>
            </a>
          )}
        </nav>
      </main>
      <Toc items={toc.map(({ url, depth, title }) => ({ id: url.slice(1), depth, title }))}>
        <CopyPage url={markdownUrl(page)} />
        {file && (
          <a href={`${REPOSITORY}/${file}`} target="_blank" rel="noopener">
            See it on GitHub
          </a>
        )}
      </Toc>
    </Frame>
  )
}

export const generateStaticParams = () => source.generateParams()
export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = await pageOf(props)
  const { title, description } = page.data
  return { title, description, alternates: { canonical: page.url } }
}
