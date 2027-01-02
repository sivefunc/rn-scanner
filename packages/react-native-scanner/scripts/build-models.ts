// Writes `models/` for npm: every model of `packages/models` as a typed module with its manifest, and its license as
// text. Not the model files: `npx @sivefunc/react-native-scanner model` downloads them
// (bin/react-native-scanner.js). Part of `bun run lib:build`.

import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseManifest } from '../src/manifest'

const models = fileURLToPath(new URL('../../models/', import.meta.url))
const out = fileURLToPath(new URL('../models/', import.meta.url))

await rm(out, { recursive: true, force: true })
await mkdir(out)
const ids: string[] = []
for (const dir of (await readdir(models)).sort()) {
  const read = (name: string) => Bun.file(join(models, dir, name)).text()
  const manifest = parseManifest(JSON.parse(await read('manifest.json')))
  if (manifest.id !== dir)
    throw new Error(`packages/models/${dir} has the manifest of ${manifest.id}`)
  ids.push(dir)
  await Bun.write(join(out, `${dir}.js`), `export default ${JSON.stringify(manifest, null, 2)}\n`)
  await Bun.write(
    join(out, `${dir}.d.ts`),
    `import type { ModelManifest } from '../types/native/index.js'\n/** The manifest of ${dir} ${manifest.version}. */\ndeclare const manifest: ModelManifest\nexport default manifest\n`,
  )
  await Bun.write(
    join(out, `${dir}.LICENSE.txt`),
    `${(await read('NOTICE')).trim()}\n\n${'-'.repeat(80)}\n\n${await read('LICENSE')}`,
  )
}
await Bun.write(join(out, 'ids.json'), `${JSON.stringify(ids)}\n`)
console.log(`wrote models/: ${ids.join(', ')}`)
