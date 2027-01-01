// Compiles the package for npm: JavaScript in `lib/`, types in `types/native` and `types/web`. Run: bun run lib:build
//
// TypeScript runs twice, as iOS and Android resolve the files and as the web does. The JavaScript comes together in
// one folder: an app's bundler picks `detector.web.js` or `detector.js` by platform. TypeScript in an app does not,
// so each platform has its own types, and in those of the web the `.web` in the names goes.

import { readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const tsc = Bun.resolveSync('typescript/bin/tsc', root)

await Promise.all(
  ['lib', 'types'].map((dir) => rm(join(root, dir), { recursive: true, force: true })),
)
for (const config of ['tsconfig.lib.json', 'tsconfig.lib.web.json']) {
  await Bun.$`bun ${tsc} -p ${join(root, config)}`
}

const web = join(root, 'types/web')
for (const file of await readdir(web, { recursive: true })) {
  if (!file.endsWith('.d.ts')) continue
  const path = join(web, file)
  const plain = path.replace(/\.web\.d\.ts$/, '.d.ts')
  if (plain !== path) {
    if (await Bun.file(plain).exists()) throw new Error(`${file} and its plain name are both there`)
    await rename(path, plain)
  }
  const types = await Bun.file(plain).text()
  await Bun.write(plain, types.replace(/(from |import\()'(\.[^']*)\.web'/g, "$1'$2'"))
}
console.log('wrote lib/, types/native/ and types/web/')
