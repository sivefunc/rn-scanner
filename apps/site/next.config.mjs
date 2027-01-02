import { createMDX } from 'fumadocs-mdx/next'

/** @type {import('next').NextConfig} */
const config = {
  // Static files only: no server runs the site.
  output: 'export',
  reactStrictMode: true,
  // Next writes an AGENTS.md of its own otherwise.
  experimental: { agentUpgrade: false },
  // The repository's root, where the library's sources and the benchmark results are.
  turbopack: { root: new URL('../..', import.meta.url).pathname },
}
export default createMDX()(config)
