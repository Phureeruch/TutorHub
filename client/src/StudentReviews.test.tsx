// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createSeedDb } from './data/seedData'
import { renderAppAt, SEED } from './test/renderApp'

afterEach(cleanup)

describe('Student Review Submission & In-Place Editing (F-17, AC-17.1, AC-17.4, STS-17.6)', () => {
  it('allows student to submit a review for a COMPLETED booking and edit it in place', async () => {
    const user = userEvent.setup()
    const now = new Date()
    const db = createSeedDb(now)

    const target = db.bookings.find((b) => b.studentId === SEED.CHARLIE)
    expect(target).toBeDefined()
    if (!target) return
    target.status = 'COMPLETED'
    target.lessonSummary = 'Covered recursion and trees.'

    renderAppAt('/student/bookings', SEED.CHARLIE, db)

    expect(await screen.findByRole('heading', { level: 1, name: /My bookings/i })).toBeTruthy()

    // Click "Write a review" for the completed booking
    const writeBtn = screen.getByRole('button', { name: new RegExp(`Write a review for booking #${target.id}`, 'i') })
    await user.click(writeBtn)

    // Select 5 stars and enter comment
    const star5 = await screen.findByRole('radio', { name: /5 stars/i })
    await user.click(star5)

    const commentInput = screen.getByLabelText(/Your review/i)
    await user.type(commentInput, 'Great explanation!')

    const submitBtn = screen.getByRole('button', { name: /^Submit review$/i })
    await user.click(submitBtn)

    // Review is displayed and "Edit review" button appears
    expect(await screen.findByText('Great explanation!')).toBeTruthy()
    const editBtn = screen.getByRole('button', { name: new RegExp(`Edit review for booking #${target.id}`, 'i') })
    await user.click(editBtn)

    // Edit to 4 stars and update comment
    const star4 = await screen.findByRole('radio', { name: /4 stars/i })
    await user.click(star4)

    const editComment = screen.getByLabelText(/Your review/i)
    await user.clear(editComment)
    await user.type(editComment, 'Updated notes after exam.')

    const saveBtn = screen.getByRole('button', { name: /^Save changes$/i })
    await user.click(saveBtn)

    expect(await screen.findByText('Updated notes after exam.')).toBeTruthy()
  })
})
