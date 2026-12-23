import { describe, expect, it } from 'vitest'
import { mount, RouterLinkStub } from '@vue/test-utils'
import FormInput from '@/components/admin/FormInput.vue'

const field = (props: Record<string, unknown>) =>
  mount(FormInput, {
    props: { label: 'Category', kind: 'select', options: [], ...props },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })

describe('FormInput with nothing to choose yet', () => {
  const hintLink = { label: 'Add categories', to: '/categories' }

  it('links to where to add some, after the hint', () => {
    const w = field({ hint: 'No categories yet.', hintLink })
    expect(w.text()).toContain('No categories yet. Add categories')
    expect(w.findComponent(RouterLinkStub).props('to')).toBe('/categories')
    // Read with the control.
    expect(w.find('select').attributes('aria-describedby')).toBe(w.find('p').attributes('id'))
  })

  it('keeps the link when an error takes the hint’s place', () => {
    const w = field({ hint: 'No categories yet.', hintLink, error: 'Category can’t be empty.' })
    expect(w.find('[role=alert]').text()).toBe('Category can’t be empty. Add categories')
    expect(w.text()).not.toContain('No categories yet.')
  })

  it('is just the hint without one', () => {
    expect(field({ hint: 'Pick one.' }).findComponent(RouterLinkStub).exists()).toBe(false)
  })
})
