import { agents, SITE } from '@/lib/source'

export const revalidate = false
export const GET = async () =>
  new Response(
    `# react-native-scanner

> Open-source document scanner for React Native: iOS, Android and web. The model runs on the device, the core is C++, and the license is MIT.

Each page is also Markdown: add \`.md\` to its address. All of them in one file: ${SITE}/llms-full.txt

${await agents.index()}`,
  )
