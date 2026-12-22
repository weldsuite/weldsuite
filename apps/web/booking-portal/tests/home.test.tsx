import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Route } from '@/src/routes/index'
import { renderInPortal, t } from './render'

describe('the landing page', () => {
  it('tells the visitor to use the link they were sent, with an example on this portal', () => {
    const Home = Route.options.component!
    renderInPortal(<Home />)
    expect(screen.getByRole('heading', { level: 1, name: t.home.title })).toBeTruthy()
    expect(document.body.textContent).toContain('https://book.example.org/acme/intro-call')
  })
})
