// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createSeedDb } from './data/seedData'
import { renderAppAt, SEED } from './test/renderApp'

afterEach(cleanup)

describe('Tutor Aggregate Rating Display (F-18, AC-18.2, AC-18.4, STS-18.4)', () => {
  it('displays 1-decimal average rating and review count for rated tutors and "No reviews yet" for unrated tutors', async () => {
    const user = userEvent.setup()
    const now = new Date()
    const db = createSeedDb(now)

    const aliceBooking = db.bookings.find((b) => b.tutorId === SEED.ALICE)
    expect(aliceBooking).toBeDefined()
    if (!aliceBooking) return

    aliceBooking.status = 'COMPLETED'
    aliceBooking.review = {
      id: 1,
      bookingId: aliceBooking.id,
      studentId: SEED.CHARLIE,
      rating: 5,
      comment: 'Crystal clear explanations!',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }

    // Add a second completed booking + 4-star review for Alice so average is 4.5 (2 reviews)
    db.bookings.push({
      ...aliceBooking,
      id: 99,
      review: {
        id: 2,
        bookingId: 99,
        studentId: SEED.CHARLIE,
        rating: 4,
        comment: 'Very helpful debugging session.',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    })

    renderAppAt('/student/discover', SEED.CHARLIE, db)

    expect(await screen.findByText(/4\.5\s*\(2 reviews\)/i)).toBeTruthy()
    expect(screen.getByText(/No reviews yet/i)).toBeTruthy()

    const viewReviewsBtn = screen.getByRole('button', { name: /View reviews for Alice/i })
    await user.click(viewReviewsBtn)

    expect(await screen.findByText('Crystal clear explanations!')).toBeTruthy()
    expect(screen.getByText('Very helpful debugging session.')).toBeTruthy()
    expect(screen.queryByText('charlie@tutorhub.dev')).toBeNull()
  })
})
