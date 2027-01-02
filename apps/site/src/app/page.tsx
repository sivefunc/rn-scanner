import Link from 'next/link'

// The home page comes in its own pull request.
export default function Home() {
  return (
    <main>
      <h1>react-native-scanner</h1>
      <Link href="/docs">Docs</Link>
    </main>
  )
}
