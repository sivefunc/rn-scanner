import { defineConfig } from 'fumadocs-mdx/config'
import { codeTheme } from './src/lib/codeTheme'

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: {
      theme: codeTheme,
      langAlias: { jsonc: 'json', ruby: 'ruby' },
      fallbackLanguage: 'plaintext',
    },
  },
})
