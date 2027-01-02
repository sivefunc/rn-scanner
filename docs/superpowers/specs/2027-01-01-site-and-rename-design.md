# Site and new name: design

Date: 2027-01-01. Status: approved by the maintainer on 2027-01-01.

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
- The look of the home page: the mosaic of flat color tiles and dithered photos, the wooden table in pink as the hero,
  Mona Sans, fine pixels. The mosaic is for the home page only.
- The look of the docs and the benchmarks: titles whose letters are windows to moving dithered photos, each page in the
  color of its topic, the navigation in a sidebar on the left, the page's index on the right, and the content in the exact
  center of the window.
- The benchmarks open on a general view of every model. Each model has its own page after it.
- The prototype of the three is the reference.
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
- **The frame of the docs and the benchmarks.** One layout for both: sidebar, content, index. A page's `h1` is real text, and
  the letters made of photos are drawn over it in a canvas that assistive technology skips. Long titles break in two or
  three lines. With reduced motion the photo stands still; without WebGL2 the plain title shows.
- **Docs.** `/docs` opens the introduction. The README's sections become MDX pages in `content/docs`, in these groups:
  Start, Scan, Build your own, Web, iPhone, Models, How it works, In production, Reference, API. The main pages start with a
  figure to touch: the advice for a photo, the corners to drag, the wait, the filters, the steps, the models. What a figure
  shows is the library's own answer for that photo, saved in the repository with the script that made it. The README keeps
  what it is, install, a quick start and links. Nothing is written in two places.
- **API.** A page per export, generated from the TypeScript types at build time.
- **Benchmarks.** `/benchmarks` is the general view: a table to choose a model (real photos right, time for one detection,
  size of the file, false alarms, with the ties of each column), which one finds the page, where each square is one picture,
  page size, and accuracy against speed. Then a page for each model, and three more: on the phone (a frame, the model inside,
  30 minutes of memory, a capture), every number in one table, and how it is measured. Intervals are of 95 %, and where the
  repository has two runs of the same thing the page says so. `docs/PROVIDERS.md` stays as it is, for GitHub.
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

Five pull requests, each with its own checks. The site is not public until the last one.

1. **The rename:** folder, package, command, messages, docs, CI and example app. Android and iOS are built locally, since
   it touches native files. The addresses on GitHub keep the old name until the repository has the new one.
2. **The docs:** `apps/site` with Fumadocs, the frame, the letters, the pages, the figures and the API; a CI job that builds it.
3. **The benchmarks,** on the same frame.
4. **The home page.**
5. **The launch:** search engines, `llms.txt`, README and its banner, the new addresses on GitHub, and the first deploy.

## Needs the maintainer

- One sign-in to npm, to create the new package and trust the repository's workflow.
- A yes before renaming the repository on GitHub, before the first publish, and before the first deploy.

## Left to the builder

Component structure, file names inside `apps/site`, the exact text of each page (checked against the code), and how the
API pages are generated, as long as they come from the types.
