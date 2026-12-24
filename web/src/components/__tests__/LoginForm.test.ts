import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/stores/auth', async () => {
  const { reactive } = await import('vue')
  const state = reactive({
    isSignedIn: false,
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    resetPassword: vi.fn(),
  })
  return { useAuthStore: () => state }
})
vi.mock('@/lib/savedPassword', () => ({ savedPassword: vi.fn(), offerToSavePassword: vi.fn() }))
import { offerToSavePassword, savedPassword } from '@/lib/savedPassword'
import { useAuthStore } from '@/stores/auth'
import LoginForm from '../LoginForm.vue'
const auth = useAuthStore()
const render = () =>
  mount(LoginForm, {
    props: { holding: true },
    global: { stubs: { Button: { template: '<button><slot /></button>' } } },
  })
beforeEach(() => {
  auth.isSignedIn = false
  vi.mocked(auth.signInWithEmail).mockReset()
  vi.mocked(savedPassword).mockReset()
  vi.mocked(offerToSavePassword).mockReset()
})
describe('password-manager sign-in', () => {
  it('keeps the password while successful sign-in hands control to the embedding tool', async () => {
    const w = render()
    await w.get('input[name=email]').setValue('demo@example.com')
    await w.get('input[name=password]').setValue('example-password')
    vi.mocked(auth.signInWithEmail).mockImplementation(async () => {
      auth.isSignedIn = true
    })
    await w.get('form').trigger('submit')
    await flushPromises()
    expect((w.get('input[name=password]').element as HTMLInputElement).value).toBe(
      'example-password',
    )
    expect(
      (w.get('input[name=password]').element as HTMLInputElement).validity.valueMissing,
    ).toBe(false)
    w.unmount()
  })
  it('reads autofilled DOM values even when the password manager emits no input event', async () => {
    const w = render()
    ;(w.get('input[name=email]').element as HTMLInputElement).value = 'demo@example.com'
    ;(w.get('input[name=password]').element as HTMLInputElement).value =
      'autofilled-password'
    await w.get('form').trigger('submit')
    await nextTick()
    expect(auth.signInWithEmail).toHaveBeenCalledWith(
      'demo@example.com',
      'autofilled-password',
    )
    w.unmount()
  })
  it('keeps the password on a rejected sign-in but clears it when the form is reset', async () => {
    const w = render()
    await w.get('input[name=email]').setValue('demo@example.com')
    await w.get('input[name=password]').setValue('retry-password')
    vi.mocked(auth.signInWithEmail).mockRejectedValue({ code: 'auth/invalid-credential' })
    await w.get('form').trigger('submit')
    await flushPromises()
    expect((w.get('input[name=password]').element as HTMLInputElement).value).toBe(
      'retry-password',
    )
    ;(w.vm as unknown as { reset(): void }).reset()
    await nextTick()
    expect((w.get('input[name=password]').element as HTMLInputElement).value).toBe('')
    w.unmount()
  })
})
describe('a password saved on the iPhone', () => {
  const login = { email: 'demo@example.com', password: 'saved-password' }
  const offerSaved = (w: ReturnType<typeof render>) => (w.vm as unknown as { offerSaved(): Promise<void> }).offerSaved()

  it('signs in with the one they pick, without offering to save it again', async () => {
    const w = render()
    vi.mocked(savedPassword).mockResolvedValue(login)
    await offerSaved(w)
    expect(auth.signInWithEmail).toHaveBeenCalledWith(login.email, login.password)
    expect(offerToSavePassword).not.toHaveBeenCalled()
    w.unmount()
  })
  it('leaves the form alone when there’s none, or they’d rather type', async () => {
    const w = render()
    vi.mocked(savedPassword).mockResolvedValue(null)
    await offerSaved(w)
    expect(auth.signInWithEmail).not.toHaveBeenCalled()
    w.unmount()
  })
  it('offers to save a typed one, once it has worked', async () => {
    const w = render()
    await w.get('input[name=email]').setValue(login.email)
    await w.get('input[name=password]').setValue('typo')
    vi.mocked(auth.signInWithEmail).mockRejectedValueOnce({ code: 'auth/invalid-credential' })
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(offerToSavePassword).not.toHaveBeenCalled()
    await w.get('input[name=password]').setValue(login.password)
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(offerToSavePassword).toHaveBeenCalledWith(login)
    w.unmount()
  })
})
