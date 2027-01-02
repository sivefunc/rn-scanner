import Link from 'next/link'
import { MenuButton } from './MenuButton'
import { Search } from './Search'
import { ThemeButton } from './theme'

/** The corners of a page being framed. */
const Logo = () => (
  <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true">
    <path
      d="M2 7V2h5M15 2h5v5M20 15v5h-5M7 20H2v-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
    />
    <path d="M7 7h8v8H7z" fill="currentColor" />
  </svg>
)

/** The bar on top of the docs and the benchmarks. */
export function Header({ section }: { section: 'docs' | 'benchmarks' }) {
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
        <a href="https://github.com/sivefunc/rn-scanner">GitHub</a>
        <ThemeButton />
        <MenuButton />
      </nav>
    </header>
  )
}
