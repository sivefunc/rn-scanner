#!/usr/bin/env node
// `npx @sivefunc/react-native-scanner model`: downloads a model into the app and checks that it is the one of its
// manifest. The scope is part of the command: `react-native-scanner` alone is somebody else's package on npm.
//
// The library has the manifest of every model (link, sha256, license) and not the files, so an app carries only the
// one it uses. The file goes into the app's own folder, to be bundled with it: nothing is downloaded from here while
// the app runs. Plain JavaScript without dependencies, for Node 20 and later.

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'

const DEFAULT = 'docaligner-fastvit-t8'
const USAGE = `Usage:
  npx @sivefunc/react-native-scanner model [name] [--to <folder>]
      Download a model into the app (default: ${DEFAULT}, assets/models)
  npx @sivefunc/react-native-scanner models
      List the models

How they compare: https://github.com/sivefunc/rn-scanner/blob/main/docs/PROVIDERS.md`

const models = new URL('../models/', import.meta.url)
const ids = JSON.parse(await readFile(new URL('ids.json', models), 'utf8'))

/** Ends with a message for a person, not a stack. */
function fail(message) {
  console.error(`react-native-scanner: ${message}`)
  process.exit(1)
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const megabytes = (bytes) => `${(bytes.length / 1e6).toFixed(1)} MB`

async function download(manifest) {
  let response
  try {
    response = await fetch(manifest.url)
  } catch (e) {
    fail(`cannot download ${manifest.url}: ${e.cause?.message ?? e.message}`)
  }
  if (!response.ok) fail(`cannot download ${manifest.url}: HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const found = sha256(bytes)
  if (found !== manifest.sha256) {
    fail(`${manifest.url} is not the file of the manifest: sha256 ${found}, not ${manifest.sha256}`)
  }
  return bytes
}

async function model(id, folder) {
  if (!ids.includes(id)) fail(`there is no model '${id}'. There are: ${ids.join(', ')}`)
  const { default: manifest } = await import(new URL(`${id}.js`, models))
  const file = join(folder, `${id}.onnx`)
  const there = await readFile(file).catch(() => null)
  if (there && sha256(there) === manifest.sha256) {
    console.log(`${file} is there already`)
  } else {
    console.log(`downloading ${id} ${manifest.version} ...`)
    const bytes = await download(manifest)
    await mkdir(folder, { recursive: true })
    // Under another name until it is whole: a file cut off half way would look like a model.
    const part = `${file}.part`
    try {
      await writeFile(part, bytes)
      await rename(part, file)
    } finally {
      await rm(part, { force: true })
    }
    console.log(`${file}: ${megabytes(bytes)}, sha256 checked`)
  }
  // The licenses of the weights ask for it to travel with them.
  await copyFile(new URL(`${id}.LICENSE.txt`, models), join(folder, `${id}.LICENSE.txt`))
  const path = relative('.', file).replaceAll('\\', '/')
  console.log(`
In the app:
  import manifest from '@sivefunc/react-native-scanner/models/${id}'
  const model = require('./${path}')
and 'onnx' in resolver.assetExts of metro.config.js.`)
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    to: { type: 'string', default: join('assets', 'models') },
    help: { type: 'boolean', short: 'h' },
  },
})
const [command, name = DEFAULT, ...rest] = positionals
if (values.help || command === undefined) console.log(USAGE)
else if (command === 'models') {
  for (const id of ids) {
    const { default: manifest } = await import(new URL(`${id}.js`, models))
    const note = id === DEFAULT ? ' (default)' : ''
    console.log(
      `${id}${note}\n  version ${manifest.version}, weights ${manifest.license.weights}\n  ${manifest.url}`,
    )
  }
} else if (command === 'model' && rest.length === 0) await model(name, values.to)
else fail(`unknown command '${positionals.join(' ')}'\n\n${USAGE}`)
