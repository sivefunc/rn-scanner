// The last step of the site's build: puts each page's Markdown next to it, and fails on a link that goes nowhere.

import { cp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const out = fileURLToPath(new URL('../out', import.meta.url))

// `/md/docs/guidance.md` is `/docs/guidance.md` (see src/app/md).
const markdown = [...new Bun.Glob('**/*.md').scanSync(`${out}/md`)]
await cp(`${out}/md`, out, { recursive: true })
await rm(`${out}/md`, { recursive: true })

const files = new Set(new Bun.Glob('**/*').scanSync(out))
/** The file that Cloudflare serves for an address: itself, or the page with that name. */
const fileOf = (path: string) =>
  [path, `${path}.html`, `${path}/index.html`.replace(/^\//, '')].find((file) => files.has(file))

const ids = new Map<string, Set<string>>()
for (const file of files) {
  if (!file.endsWith('.html')) continue
  const html = await Bun.file(`${out}/${file}`).text()
  ids.set(file, new Set([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id!)))
}
const broken: string[] = []
let links = 0
for (const file of ids.keys()) {
  const html = await Bun.file(`${out}/${file}`).text()
  for (const [, href] of html.matchAll(/<a [^>]*?href="([^"]+)"/g)) {
    if (!/^[/#]/.test(href!)) continue
    links++
    const [path, id] = decodeURIComponent(href!.replaceAll('&amp;', '&')).split('#')
    const target = path ? fileOf(path.slice(1) || 'index') : file
    if (!target || (id && !ids.get(target)?.has(id))) broken.push(`${file}: ${href}`)
  }
}
if (broken.length > 0) throw new Error(`links that go nowhere:\n${[...new Set(broken)].join('\n')}`)
console.log(`${ids.size} pages, ${markdown.length} of them as Markdown, ${links} links checked`)
