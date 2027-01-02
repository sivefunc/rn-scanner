# Site and new name: design

Date: 2027-01-01. Status: waiting for approval.

## Intent

The library needs a name people can find and a place where they can see what it does, learn it and check its
numbers. The README has grown to 768 lines and holds all of it at once.

- **New name:** react-native-scanner. On npm, `@sivefunc/react-native-scanner`.
- **One site, `scanner.joan.engineer`:** a home page, full documentation under `/docs`, and the benchmarks with every
  detail under `/benchmarks`.

## Goals

- Someone who arrives from a search understands the library on the home page and has it running with the docs.
- Every exported function and type has its page, generated from the code, so it cannot be out of date.
- Every benchmark number on the site is read from `tools/benchmark/results/` when the site is built.
- Agents can read everything: `llms.txt`, `llms-full.txt`, and each page as Markdown.

## Not goals

- No blog, no versions of the docs, no translations, no comments, no analytics.
- No server: the site is static files.
- No change in the library's behavior.

## Decided by the maintainer (2027-01-01)

- The npm name, and that the docs and the benchmarks live inside the same site.
- The look: the mosaic of flat color tiles and dithered photos, the wooden table in pink as the hero, Mona Sans, fine
  pixels. The prototype of the three pages is the reference.
- Fumadocs for the documentation.

## Approaches

| Approach                                       | For                                                                                                            | Against                                                                         |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Fumadocs with a static export** (chosen)     | Search, sidebar, `llms.txt` and page actions are made; takes our design; the documentation VisionCamera's uses | Next.js and React in the repository, only for the site                          |
| A static site built by a script, as Trazo's is | No framework                                                                                                   | We would write and keep the search, the sidebar, the table of contents, the MDX |
| Astro Starlight                                | Light                                                                                                          | Its look is harder to replace; the home page's React code would be an island    |

Checked on 2027-01-01 in Fumadocs' documentation: with `output: 'export'` the search index is a static file and the
search runs in the browser; its chat and MCP server need a server and are left out.

## The rename

| What                                                                            | Change                                                                                        |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| npm package                                                                     | `@sivefunc/react-native-scanner`, from 0.3.0. `rn-scanner` stays published, marked as renamed |
| GitHub repository                                                               | `react-native-scanner`. GitHub redirects the old address                                      |
| Folder                                                                          | `packages/react-native-scanner`                                                               |
| Command                                                                         | `npx @sivefunc/react-native-scanner model`                                                    |
| README, docs, example app, error messages, CI, CodeRabbit                       | The new name                                                                                  |
| C++ namespace, Nitro and pod names, build switches (`RnScanner_…`, `rnscanner`) | Not changed: nobody imports them, and apps already have the switches in their files           |

- The command always carries the scope. `react-native-scanner` alone is another package on npm, and `npx` would
  download that one when ours is not installed.
- The manifests of published versions download models from `github.com/sivefunc/rn-scanner/releases`. They keep working
  through GitHub's redirect as long as no new repository takes the old name.
- Apps on `rn-scanner` keep working and change the name in their imports when they want to.

## The site

`apps/site`: Next.js and Fumadocs, exported to static files and served by Cloudflare, with its own `wrangler.jsonc`.

- **Home.** The prototype, in React components. One shared WebGL2 context draws every dithered photo. With reduced
  motion it stands still; without WebGL2 each tile keeps its color and its text.
- **Docs.** Plain to read: no tiles. `/docs` opens the introduction, and each page has one band with its topic's photo.
  The README's sections become MDX pages in `content/docs`, in these groups: Start, Scan, Build your own, Web,
  iPhone, Models, How it works, In production, Reference, API. The README keeps what it is, install, a quick start and
  links. Nothing is written in two places.
- **API.** A page per export, generated from the TypeScript types at build time.
- **Benchmarks.** Scores by picture set with their 95 % intervals, accuracy against speed, where the time goes, page
  size, cut pages, 30 minutes of memory, a capture step by step, what the numbers do not say, and how to run them.
  `docs/PROVIDERS.md` stays as it is, for GitHub.
- **Search engines.** Title, description, canonical address and an image for each page, `sitemap.xml`, `robots.txt`, and
  structured data on the home page.
- **Pictures.** CC0 or public domain, listed with their source in the site's folder. None shows a person, a name or a
  readable private document.
- **README banner and social image:** the pink table with the name, light and dark.

## Checks

- CI builds the site on every pull request, and fails on a broken link, on an export without a page, and on a number that
  is not in the results.
- Looked at in Chrome, Firefox and Safari, on a phone, in light and dark, and with reduced motion.
- The rename goes through the whole CI, the consumer test of the packed library, and local Android and iOS builds.

## Order

1. The rename, in one pull request.
2. The site with its docs and API.
3. The home page.
4. The benchmarks.
5. Search engines, text for agents, README, banner, and the first deploy.

## Needs the maintainer

- One sign-in to npm, to create the new package and trust the repository's workflow.
- A yes before renaming the repository on GitHub, before the first publish, and before the first deploy.

## Left to the builder

Component structure, file names inside `apps/site`, the exact text of each page (checked against the code), and how the
API pages are generated, as long as they come from the types.
