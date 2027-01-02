// Writes the API reference, a page for each thing the library exports, from its TypeScript types and doc comments.
// Part of `bun run build` and `bun run dev`: the pages are not in git, so they cannot be out of date.
//
// The pages are Markdown and not MDX, where the `<` and `{` of a type would be code.

import { mkdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const out = fileURLToPath(new URL('../content/docs/api', import.meta.url))
const NAME = '@sivefunc/react-native-scanner'
const SOURCES = 'https://github.com/sivefunc/react-native-scanner/blob/main'
/** The entries of the package, as in its `exports`. A name both of them have counts for the first. */
const ENTRIES = { '': 'index.ts', '/web': 'webEntry.ts', '/expo': 'expo.ts' }
const KINDS = ['Components', 'Hooks', 'Functions', 'Constants', 'Classes', 'Types'] as const

interface Member {
  name: string
  type: string
  doc: string
}
interface Entry {
  name: string
  kind: (typeof KINDS)[number]
  /** How it is declared, without its body. Undefined for an interface or a class: its members say it. */
  signature?: string
  doc: string
  returns: string | undefined
  throws: string[]
  members: Member[]
  membersTitle: string
  from: string
  source: string
}

const library = `${root}packages/react-native-scanner/src`
const config = ts.parseJsonConfigFileContent(
  ts.readConfigFile(`${root}tsconfig.json`, ts.sys.readFile).config,
  ts.sys,
  root,
)
const program = ts.createProgram(
  Object.values(ENTRIES).map((file) => `${library}/${file}`),
  { ...config.options, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.Preserve },
)
const checker = program.getTypeChecker()

/** `{@link X}` as code, which becomes a link later if `X` has a page. */
const plain = (parts: readonly ts.SymbolDisplayPart[] | undefined) =>
  ts
    .displayPartsToString(parts as ts.SymbolDisplayPart[])
    .replace(
      /\{@link\s+([^}|]+)(?:\|([^}]+))?\}/g,
      (_, name, text) => `\`${(text ?? name).trim()}\``,
    )
    .trim()
const oneLine = (text: string) => text.replace(/import\("[^"]+"\)\./g, '').replace(/\s+/g, ' ')
const docOf = (symbol: ts.Symbol) => plain(symbol.getDocumentationComment(checker))
const isOurs = (node: ts.Node | undefined) =>
  node !== undefined && !node.getSourceFile().fileName.includes('/node_modules/')

function membersOf(type: ts.Type): Member[] {
  return type
    .getProperties()
    .filter((property) => isOurs(property.declarations?.[0]))
    .map((property) => {
      const node = property.declarations![0]!
      const written = 'type' in node ? (node.type as ts.Node | undefined)?.getText() : undefined
      const optional = (property.flags & ts.SymbolFlags.Optional) !== 0
      return {
        name: property.name + (optional ? '?' : ''),
        type: oneLine(
          written ?? checker.typeToString(checker.getTypeOfSymbolAtLocation(property, node), node),
        ),
        doc: docOf(property),
      }
    })
}

function describe(name: string, symbol: ts.Symbol, node: ts.Declaration, from: string): Entry {
  const tags = symbol.getJsDocTags(checker)
  const textOf = (tag: string) => tags.filter((t) => t.name === tag).map((t) => plain(t.text))
  const file = node.getSourceFile()
  const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const base = {
    name,
    from,
    doc: docOf(symbol),
    returns: textOf('returns')[0],
    throws: textOf('throws'),
    source: `${file.fileName.replace(root, '')}#L${line}`,
  }
  if (
    ts.isInterfaceDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type))
  ) {
    const members = membersOf(checker.getDeclaredTypeOfSymbol(symbol))
    return ts.isClassDeclaration(node)
      ? { ...base, kind: 'Classes', members, membersTitle: 'Members' }
      : { ...base, kind: 'Types', members, membersTitle: 'Fields' }
  }
  if (ts.isTypeAliasDeclaration(node)) {
    // A union reads better with one option on each line.
    const union = oneLine(node.type.getText()).replace(/^\| /, '')
    const signature = `type ${name} = ${/' \| '/.test(union) ? `\n  | ${union.replace(/ \| /g, '\n  | ')}` : union}`
    return { ...base, kind: 'Types', signature, members: [], membersTitle: '' }
  }
  const type = checker.getTypeOfSymbolAtLocation(symbol, node)
  const call = type.getCallSignatures()[0]
  const isComponent = /^[A-Z][a-z]/.test(name)
  if (!call) {
    const signature = `const ${name}: ${oneLine(checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation))}`
    return {
      ...base,
      kind: isComponent ? 'Components' : 'Constants',
      signature,
      members: [],
      membersTitle: '',
    }
  }
  return {
    ...base,
    kind: /^use[A-Z]/.test(name) ? 'Hooks' : isComponent ? 'Components' : 'Functions',
    signature: `function ${name}${oneLine(checker.signatureToString(call, node, ts.TypeFormatFlags.NoTruncation))}`,
    members: call.getParameters().map((parameter) => ({
      name: parameter.name,
      type: oneLine(checker.typeToString(checker.getTypeOfSymbolAtLocation(parameter, node), node)),
      doc: docOf(parameter),
    })),
    membersTitle: 'Parameters',
  }
}

const entries = new Map<string, Entry>()
for (const [from, file] of Object.entries(ENTRIES)) {
  const module = checker.getSymbolAtLocation(program.getSourceFile(`${library}/${file}`)!)!
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol =
      exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    const node = symbol.declarations?.[0]
    if (!node || !isOurs(node) || entries.has(exported.name)) continue
    entries.set(exported.name, describe(exported.name, symbol, node, from))
  }
}

/**
 * The last part of a page's address. `webFiles` and its type `WebFiles` would be one file on macOS and two on
 * Linux, so the type says what it is.
 */
function slugOf({ name, kind }: Entry): string {
  const twin = [...entries.keys()].some((n) => n !== name && n.toLowerCase() === name.toLowerCase())
  return twin && kind === 'Types' ? `${name}-type` : name
}
const linkTo = (name: string) => `/docs/api/${slugOf(entries.get(name)!)}`

const cell = (text: string) => text.replaceAll('|', '\\|').replace(/\n+/g, ' ')
const code = (text: string) => `\`${cell(text)}\``
/** Names of other pages, in code, as links to them. */
const linked = (text: string, self: string) =>
  text.replace(/(?<!\[)`(\w+)`(?!\])/g, (match, name: string) =>
    entries.has(name) && name !== self ? `[${match}](${linkTo(name)})` : match,
  )

function pageOf(entry: Entry): string {
  const { name, kind, from, signature, doc, members, membersTitle } = entry
  const mentioned =
    `${signature ?? ''} ${members.map((m) => m.type).join(' ')}`.match(/[A-Z]\w+/g) ?? []
  const related = [...new Set(mentioned)].filter((other) => other !== name && entries.has(other))
  const summary = doc
    .split(/(?<=\.)\s/)[0]!
    .replaceAll('`', '')
    .replace(/\n/g, ' ')
  return [
    `---\ntitle: ${name}\ndescription: ${JSON.stringify(summary)}\n---`,
    `\`\`\`ts\nimport { ${kind === 'Types' ? 'type ' : ''}${name} } from '${NAME}${from}'${signature ? `\n\n${signature}` : ''}\n\`\`\``,
    linked(doc, name),
    members.length > 0 &&
      [
        `## ${membersTitle}\n`,
        '| Name | Type | |\n| --- | --- | --- |',
        ...members.map(
          (m) => `| ${code(m.name)} | ${code(m.type)} | ${linked(cell(m.doc), name)} |`,
        ),
      ].join('\n'),
    entry.returns && `## Returns\n\n${linked(entry.returns, name)}`,
    entry.throws.length > 0 && `## Throws\n\n${linked(entry.throws.join('\n\n'), name)}`,
    related.length > 0 &&
      `## Related\n\n${related.map((other) => `[\`${other}\`](${linkTo(other)})`).join(' · ')}`,
    `Defined in [${entry.source.replace(/.*\//, '').replace('#L', ':')}](${SOURCES}/${entry.source}).`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

for (const { name, doc } of entries.values())
  if (!doc) throw new Error(`${name} has no doc comment`)

await rm(out, { recursive: true, force: true })
for (const kind of KINDS) {
  const folder = `${out}/(${kind.toLowerCase()})`
  const ofKind = [...entries.values()].filter((entry) => entry.kind === kind)
  await mkdir(folder, { recursive: true })
  for (const entry of ofKind) await Bun.write(`${folder}/${slugOf(entry)}.md`, `${pageOf(entry)}\n`)
  const pages = ofKind.map(slugOf).sort((a, b) => a.localeCompare(b))
  await Bun.write(`${folder}/meta.json`, JSON.stringify({ title: kind, pages }))
}
await Bun.write(
  `${out}/meta.json`,
  JSON.stringify({ title: 'API', pages: KINDS.map((kind) => `(${kind.toLowerCase()})`) }),
)
console.log(`${entries.size} API pages`)
