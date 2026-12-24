// Swiping back in Safari and the iOS app shows a picture of the last page
// under this one, but only if the browser is the one putting scroll positions
// back ('auto'), or both pages happen to be scrolled the same: otherwise it's
// a blank page until the swipe is over. The router puts them back itself, so
// it asks for 'manual' (and only remembers positions while it is).
//
// So: 'auto' while a page is up, for the swipe to find, and 'manual' for the
// moment Back or Forward is handled, so the browser leaves the scroll alone.
// (Each history entry has its own setting. By popstate it's the arriving one's.)

/** Call before the router's made: its listeners have to run after these. */
export function keepSwipePicture() {
  const manual = () => (history.scrollRestoration = 'manual')
  const auto = () => (history.scrollRestoration = 'auto')
  addEventListener('popstate', () => {
    manual()
    setTimeout(auto)
  })
  // Closing or reloading: the router puts this page's scroll back next time.
  addEventListener('pagehide', manual)
  // Shown again from memory, or loaded: past any scrolling the browser would do.
  addEventListener('pageshow', () => setTimeout(auto))
}
