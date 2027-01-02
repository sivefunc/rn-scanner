import Link from 'next/link'

interface Page {
  url: string
  title: string
}
/** The pages before and after this one. */
export function Neighbors({ previous, next }: { previous?: Page; next?: Page }) {
  return (
    <nav className="neighbors" aria-label="Pages around this one">
      {previous ? (
        <Link href={previous.url}>
          <span>Previous</span>
          <b>{previous.title}</b>
        </Link>
      ) : (
        <i />
      )}
      {next && (
        <Link href={next.url}>
          <span>Next</span>
          <b>{next.title}</b>
        </Link>
      )}
    </nav>
  )
}
