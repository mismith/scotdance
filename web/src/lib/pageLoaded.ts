// The page you opened comes first. What only helps later (chat, analytics,
// error reports, the code for other pages) waits until its data has arrived:
// on a slow connection, as in most halls, everything loading at once held
// the page itself up by seconds.

// One read often leads straight to the next (a competition, then its
// dancers), so it's only done once nothing new has started for a moment.
const QUIET_MS = 250

let reads = 0
let quiet: ReturnType<typeof setTimeout> | undefined
let resolve: () => void

/** Settles once the first page has what it asked for. */
export const pageLoaded = new Promise<void>((r) => (resolve = r))

/** Something the page is waiting for has started; call what's returned when it ends, however it ends. */
export function reading(): () => void {
  let ended = false
  reads++
  clearTimeout(quiet)
  return () => {
    if (ended) return
    ended = true
    if (!--reads) quiet = setTimeout(resolve, QUIET_MS)
  }
}
