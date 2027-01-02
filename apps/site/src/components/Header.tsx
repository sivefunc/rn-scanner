import Link from 'next/link'
import { Logo } from './Logo'
import { MenuButton } from './MenuButton'
import { Search } from './Search'
import { ThemeButton } from './theme'

/** The bar on top of every page but the home one. */
export function Header({ section }: { section?: 'docs' | 'benchmarks' }) {
  return (
    <header className="header">
      <Link href="/" className="brand">
        <Logo />
        <span>react-native-scanner</span>
      </Link>
      <Search />
      <nav aria-label="Site">
        <Link href="/docs" aria-current={section === 'docs' ? 'true' : undefined}>
          Docs
        </Link>
        <Link href="/benchmarks" aria-current={section === 'benchmarks' ? 'true' : undefined}>
          Benchmarks
        </Link>
        <a href="https://github.com/sivefunc/react-native-scanner">GitHub</a>
        <ThemeButton />
        {section && <MenuButton />}
      </nav>
    </header>
  )
}
