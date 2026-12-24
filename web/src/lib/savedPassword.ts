import { nativePlugin } from '@/lib/native'

// The password saved for scotdance.app, in the apps. Phones match saved
// passwords to a page's address, and the app's pages are at localhost, so the
// keyboard never offers it there (moving them to scotdance.app would sign
// everyone out). The apps ask for it instead (ScotDancePlugin): the phone shows
// its own sheet, with Face ID or a fingerprint. Browsers fill it in themselves.
export interface SavedPassword {
  email: string
  password: string
}
interface SavedPasswordPlugin {
  savedPassword?: () => Promise<Partial<SavedPassword>>
  savePassword?: (o: SavedPassword) => Promise<void>
}
const plugin = () => nativePlugin<SavedPasswordPlugin>('ScotDance')

/** The saved one they pick, or null: none saved, or not this time. */
export async function savedPassword(): Promise<SavedPassword | null> {
  const saved = await plugin()?.savedPassword?.().catch(() => null)
  return saved?.email && saved.password ? { email: saved.email, password: saved.password } : null
}

/** Offers to save one that just worked. The phone asks them first. */
export function offerToSavePassword(login: SavedPassword) {
  void plugin()?.savePassword?.(login).catch(() => {})
}
