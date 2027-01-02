/** Code takes its colors from CSS variables (`--shiki-…`, styles/prose.css), so they follow the page's color and theme. */
export const codeTheme = {
  name: 'page',
  appearance: 'light',
  style: { syntax: {} },
  cssVariables: true,
} as const
