import '@fontsource-variable/mona-sans/wdth.css'
import { GeistMono } from 'geist/font/mono'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { THEME_SCRIPT } from '@/components/theme'
import { SITE } from '@/lib/source'
import '@/styles/base.css'
import '@/styles/frame.css'
import '@/styles/prose.css'
import '@/styles/figures.css'
import '@/styles/benchmarks.css'
import '@/styles/home.css'

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: 'react-native-scanner', template: '%s · react-native-scanner' },
  description: 'Open-source document scanner for React Native: iOS, Android and web.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The theme's script changes an attribute of the document before React takes it.
    <html lang="en" className={GeistMono.variable} suppressHydrationWarning>
      <body>
        {/* First in the body and not in a <head> of ours: with one, React sometimes lost its place while it took a
            page loaded with many others (19.3, error 418), and drew everything again, without the theme. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {children}
      </body>
    </html>
  )
}
