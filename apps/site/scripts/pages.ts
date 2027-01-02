// Writes the docs pages that are files of the repository: the changelog, the guide to add a model and the list of other
// scanners. Part of `bun run build` and `bun run dev`; the pages are not in git, so nothing is written twice.

import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const docs = fileURLToPath(new URL('../content/docs', import.meta.url))
const ON_GITHUB = 'https://github.com/sivefunc/react-native-scanner/blob/main'
/** Files that are pages of the site, for the links between them. */
const PAGES: Record<string, string> = {
  'ADDING-A-MODEL.md': '/docs/adding-a-model',
  'PROVIDERS.md': '/benchmarks',
  'CHANGELOG.md': '/docs/changelog',
}

const read = (path: string) => Bun.file(`${root}${path}`).text()
/** The part of a file under a title, up to the next title of its level. */
function section(text: string, title: string): string {
  const start = text.indexOf(`\n${title}\n`)
  if (start < 0) throw new Error(`no section ${title}`)
  const from = start + title.length + 2
  const level = title.match(/^#+/)![0]
  const end = text.indexOf(`\n${level} `, from)
  return text.slice(from, end < 0 ? undefined : end)
}
/** Links to files of the repository, which a page of the site does not have next to it. */
const withLinks = (text: string, folder: string) =>
  text.replace(/\]\((?!https?:|#|\/)([^)\s]+)\)/g, (_, target: string) => {
    const url = new URL(target, `file:///${folder}`)
    const name = url.pathname.split('/').at(-1)!
    return `](${PAGES[name] ?? `${ON_GITHUB}${url.pathname}`}${url.hash})`
  })

async function write(path: string, title: string, description: string, body: string) {
  await Bun.write(
    `${docs}/${path}`,
    `---\ntitle: ${title}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.trim()}\n`,
  )
}

const changelog = await read('CHANGELOG.md')
await write(
  '(reference)/changelog.md',
  'Changelog',
  'What changed in each version.',
  // From the first version, without the addresses at the end, which are only for GitHub's titles.
  withLinks(changelog.slice(changelog.indexOf('\n## [')), '')
    .replace(/^\[[^\]]+\]: .*$/gm, '')
    .replace(/^## \[([^\]]+)\]/gm, '## $1'),
)
const adding = await read('docs/ADDING-A-MODEL.md')
await write(
  '(models)/adding-a-model.md',
  'Bring your own model',
  'From a file to a pull request, step by step.',
  withLinks(adding.replace(/^# .*\n/, ''), 'docs/'),
)
await write(
  '(models)/other-scanners.md',
  'Other scanners',
  'What else exists, and how each one plugs in.',
  withLinks(section(await read('docs/PROVIDERS.md'), '## Other scanners'), 'docs/'),
)
