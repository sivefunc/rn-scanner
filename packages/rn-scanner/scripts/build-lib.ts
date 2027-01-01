// Compiles the package for npm: JavaScript in `lib/`, types in `types/native` and `types/web`. Run: bun run lib:build
//
// TypeScript runs twice, as iOS and Android resolve the files and as the web does. The JavaScript comes together in
// one folder: an app's bundler picks `detector.web.js` or `detector.js` by platform, which is why its imports have
// no extension. TypeScript in an app does not pick, so each platform has its own types; in those of the web the
// `.web` in the names goes, and all of them name the whole file, as every way TypeScript resolves takes it.

import { readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const tsc = Bun.resolveSync('typescript/bin/tsc', root)

await Promise.all(
  ['lib', 'types'].map((dir) => rm(join(root, dir), { recursive: true, force: true })),
)
for (const config of ['tsconfig.lib.json', 'tsconfig.lib.web.json']) {
  await Bun.$`bun ${tsc} -p ${join(root, config)}`
}

for (const platform of ['native', 'web']) {
  const dir = join(root, 'types', platform)
  const files = (await readdir(dir, { recursive: true })).filter((file) => file.endsWith('.d.ts'))
  /** A file's name on this platform. */
  const named = (file: string) =>
    platform === 'web' ? file.replace(/\.web\.d\.ts$/, '.d.ts') : file
  const all = new Set(files.map(named))
  if (all.size < files.length) throw new Error(`types/${platform}: two files with one name`)
  for (const file of files) {
    const types = await Bun.file(join(dir, file)).text()
    const whole = types.replace(/(from |import\()'(\.[^']*)'/g, (_, before, path: string) => {
      const target = named(`${join(dirname(file), path)}.d.ts`)
      if (all.has(target)) return `${before}'${named(`${path}.d.ts`).replace(/\.d\.ts$/, '.js')}'`
      if (all.has(join(dirname(file), path, 'index.d.ts'))) return `${before}'${path}/index.js'`
      throw new Error(`types/${platform}/${file} imports ${path}, which is not there`)
    })
    if (named(file) !== file) await rm(join(dir, file))
    await Bun.write(join(dir, named(file)), whole)
  }
}
console.log('wrote lib/, types/native/ and types/web/')
