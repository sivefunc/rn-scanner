import { loader, llms } from 'fumadocs-core/source'
import { defineDocs } from 'fumadocs-mdx/macro'

// A call that the bundler reads: its options cannot come from variables.
const docs = defineDocs({ dir: 'content/docs' })

export const source = loader(docs.toFumadocsSource(), { baseUrl: '/docs' })
export type DocsPage = (typeof source)['$inferPage']

export const SITE = 'https://scanner.joan.engineer'
/** The address of a page as Markdown. `scripts/finish.ts` puts the files there. */
export const markdownUrl = (page: DocsPage) => `${page.url}.md`
/** A page as Markdown, without its figures, which are only pictures. */
export async function markdownOf(page: DocsPage): Promise<string> {
  const text = await page.data.getText('processed')
  const { title, description } = page.data
  const body = text
    .replace(/^<\w+ \/>\n+/gm, '')
    // The address of each heading, which Fumadocs writes after it.
    .replace(/^(#+ .*) \[#[^\]]+\]$/gm, '$1')
    .trim()
  return `# ${title}\n\n${description ? `${description}\n\n` : ''}${body}\n`
}
/** The files for agents. They are read outside the site, so their links have the whole address. */
export const agents = llms(source, {
  renderPage: markdownOf,
  renderUrl: ({ url }) => `${SITE}${url}.md`,
})
