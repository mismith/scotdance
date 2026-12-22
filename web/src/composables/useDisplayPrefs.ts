import { nativePlugin } from '@/lib/native'

// Text size follows the phone, not an in-app setting.
//
// On the web, the browser's own zoom and text settings already apply (all
// sizes are rem-based). Inside the native app, the WebView doesn't follow the
// phone's text-size setting, so people who need big text would get small
// text. @capacitor/text-zoom reads the phone's size, and the root font size
// grows to match, so cards, rows and ribbons grow with the words in them
// (growing the text alone cropped competitor numbers). Checked again when
// the app comes back to the foreground: the setting may have changed.

interface TextZoomPlugin {
  getPreferred(): Promise<{ value: number }>
  /** Android only: on iOS this half of the plugin is JavaScript, which isn't bundled (lib/native). */
  set?(opts: { value: number }): Promise<void>
}

// iOS goes on to 3.1, where a phone would fit a word or two across.
const MAX = 2

let applied = false

export function useDisplayPrefs() {
  if (applied) return
  applied = true
  const plugin = nativePlugin<TextZoomPlugin>('TextZoom')
  if (!plugin) return
  const apply = async () => {
    try {
      const { value } = await plugin.getPreferred()
      document.documentElement.style.fontSize = value > 1 ? `${Math.round(Math.min(value, MAX) * 100)}%` : ''
      // Android's WebView zooms text by itself as well: not on top of that.
      // (Smaller than usual only shrinks the text, so buttons stay big enough.)
      await plugin.set?.({ value: Math.min(value, 1) })
    } catch {
      /* plugin missing on this build: default size */
    }
  }
  void apply()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void apply()
  })
}
