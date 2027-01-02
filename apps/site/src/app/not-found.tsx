import Link from 'next/link'
import { Header } from '@/components/Header'
import { Colored } from '@/components/hue'
import { Title } from '@/components/Title'

export const metadata = { title: 'Page not found' }

export default function NotFound() {
  return (
    <Colored hue="pink" className="page">
      <Header />
      <main>
        <header className="page-head">
          <Title text="No page in view" photos={['cafe']} hues={['pink']} />
          <p>
            There is nothing at this address. Try the search, or start at{' '}
            <Link href="/docs">the introduction</Link>.
          </p>
        </header>
      </main>
    </Colored>
  )
}
