// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSeedDb } from './data/seedData'
import { renderAppAt, SEED } from './test/renderApp'

const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf-8')

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

afterEach(cleanup)

describe('Dark Mode Theme & UI Hardening (F-19, BRV-04, TD-02)', () => {
  it('toggles dark mode from the navbar and persists preference in localStorage', async () => {
    const user = userEvent.setup()
    renderAppAt('/student/discover', SEED.CHARLIE)

    const toggle = await screen.findByRole('button', { name: /Dark mode/i })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')

    await user.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(window.localStorage.getItem('tutorhub:theme')).toBe('dark')

    await user.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(window.localStorage.getItem('tutorhub:theme')).toBe('light')
  })

  it('defines [data-theme="dark"] token overrides and removes hardcoded bg-white classes', () => {
    const css = readSource('./index.css')
    expect(css).toMatch(/\[data-theme=['"]dark['"]\]/)
    expect(css).toMatch(/--th-bg:\s*#[0-9a-fA-F]{3,6}/)
    expect(css).toMatch(/--th-surface:\s*#[0-9a-fA-F]{3,6}/)
    expect(css).toMatch(/--th-raised:\s*#[0-9a-fA-F]{3,6}/)
    expect(css).toMatch(/--th-ink:\s*#[0-9a-fA-F]{3,6}/)
    expect(css).toMatch(/--th-blue-text:\s*#[0-9a-fA-F]{3,6}/)
    expect(css).toMatch(/html\s*\{[^}]*scroll-padding-top:\s*[\d.]+rem/)

    for (const file of [
      './components/student/StudentBookingsView.tsx',
      './components/tutor/TutorDashboardView.tsx',
      './components/ui/TutorReviewsModal.tsx',
    ]) {
      expect(readSource(file)).not.toMatch(/\bbg-white\b/)
    }
  })

  it('displays tutor aggregate rating summary and review modal on Tutor Profile (AC-18.4, BR-15)', async () => {
    const user = userEvent.setup()
    const now = new Date()
    const db = createSeedDb(now)

    const aliceBooking = db.bookings.find((b) => b.tutorId === SEED.ALICE)
    expect(aliceBooking).toBeDefined()
    if (!aliceBooking) return
    aliceBooking.status = 'COMPLETED'
    aliceBooking.lessonSummary = 'Covered BST insertion and recursion.'
    aliceBooking.review = {
      id: 1,
      bookingId: aliceBooking.id,
      studentId: SEED.CHARLIE,
      rating: 5,
      comment: 'Super clear BST explanation!',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }

    renderAppAt('/tutor/profile', SEED.ALICE, db)

    expect(await screen.findByText(/★\s*5\.0\s*\(1 review\)/i)).toBeTruthy()
    const viewBtn = screen.getByRole('button', { name: /View reviews for Alice/i })
    await user.click(viewBtn)

    expect(await screen.findByText('Super clear BST explanation!')).toBeTruthy()
    expect(screen.queryByText('charlie@tutorhub.dev')).toBeNull()
  })
})
