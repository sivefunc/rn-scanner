# Engineering rules

These apply to every change, human or agent (spec: `docs/superpowers/specs/`, section 7b).

- **Less is more.** Smallest public API that covers the view and headless levels. No option
  without a real use. No dependency the code can do without; the C++ core has none beyond the
  standard library. Add a dependency only with a stated reason in the PR.
- **Good comments.** Every public symbol has a doc comment: what, units, coordinate space,
  threading. Hot-path code and platform quirks get a comment saying why, with a source (for
  example NV12 has two planes, Android row stride). No comments that restate the code.
- **No PII, ever.** No real ID cards, faces, names, addresses or photos of people in the repo,
  fixtures, screenshots or benchmark data. Test images come from public datasets (license and
  source listed in the fixtures README) or are synthetic.
- **Neutral, factual wording.** The repo is public: no people's names, internal project names or
  private paths. Other software is described by facts (license, how to plug in, their published
  numbers labeled as theirs), never disparaged.
- **Pull requests only.** `main` is protected. Every change lands through a PR with CI green and a
  CodeRabbit review. Commits follow Conventional Commits.
- **Hot path.** No heap allocation, no exceptions and no JS inside per-frame code
  (`preprocess`, `decode*`, `measureLuma`, the frame thread).
- **Coordinates.** Quads are normalized to the upright frame, ordered TL, TR, BR, BL.
- **Tooling.** Bun 1.4.5. Before pushing run the CI commands: `bun install`,
  `bun run fmt:check`, `bun run lint`, `bun run check`, `bun run test`. Lint is Biome (lint only);
  formatting is `bun fmt` (C++: `.clang-format`).
- **Agent skills** live in `.claude/skills` and `.agents/skills` (vendored, see
  `skills-lock.json`). Do not edit them by hand.
- **Releases.** Semantic versioning, changelog, the Android 16 KB ELF check and a 30-minute soak
  on a budget Android device before 1.0.
