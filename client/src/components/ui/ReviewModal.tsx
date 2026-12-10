import { useState } from 'react'
import { ApiError } from '../../api/mockApi'
import { useMockApp } from '../../context/appContext'
import type { Booking, Review } from '../../types/types'
import { formatDay, formatTimeRange } from '../../utils/format'
import { subjectNameOf, userNameOf } from '../../utils/lookups'
import { Modal } from './Modal'

interface ReviewModalProps {
  booking: Booking
  existingReview?: Review | null
  onClose(): void
  onSaved(review: Review): void
}

export function ReviewModal({ booking, existingReview = null, onClose, onSaved }: ReviewModalProps) {
  const { db, createReview, updateReview } = useMockApp()
  const isEditing = Boolean(existingReview)
  const [rating, setRating] = useState<number>(existingReview?.rating ?? 5)
  const [comment, setComment] = useState<string>(existingReview?.comment ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async () => {
    setError(null)
    const trimmed = comment.trim()
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      setError('Rating must be a whole number from 1 to 5.')
      return
    }
    if (!trimmed) {
      setError('Enter a written review comment.')
      return
    }
    if (trimmed.length > 1000) {
      setError('Review comment must be 1000 characters or fewer.')
      return
    }

    setSubmitting(true)
    try {
      const saved = existingReview
        ? await updateReview(existingReview.id, rating, trimmed)
        : await createReview(booking.id, rating, trimmed)
      onSaved(saved)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save review.')
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={isEditing ? `Edit review for booking #${booking.id}` : `Write a review for booking #${booking.id}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline-ink" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-ink"
            onClick={() => void handleSubmit()}
            disabled={submitting}
          >
            {submitting ? 'Saving…' : isEditing ? 'Save changes' : 'Submit review'}
          </button>
        </>
      }
    >
      <div className="d-flex flex-column gap-3">
        <dl className="th-dl mb-0">
          <dt>Tutor</dt>
          <dd>{userNameOf(db, booking.tutorId, booking.tutor)}</dd>
          <dt>Subject</dt>
          <dd>{subjectNameOf(db, booking.subjectId, booking.subject)}</dd>
          <dt>When</dt>
          <dd>
            {formatDay(booking.startTime)}, {formatTimeRange(booking.startTime, booking.endTime)}
          </dd>
        </dl>

        <div>
          <span className="form-label d-block">Rating</span>
          <div className="d-flex flex-wrap gap-2" role="radiogroup" aria-label="Star rating">
            {[1, 2, 3, 4, 5].map((value) => {
              const selected = rating === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`}
                  className={`btn btn-sm ${selected ? 'btn-ink' : 'btn-outline-ink'}`}
                  onClick={() => setRating(value)}
                  disabled={submitting}
                >
                  {'★'.repeat(value)} ({value})
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <label htmlFor="review-comment" className="form-label">
            Your review
          </label>
          <textarea
            id="review-comment"
            className="form-control"
            rows={4}
            maxLength={1000}
            placeholder="Share how the lesson went and what helped most."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            disabled={submitting}
          />
          <div className="d-flex justify-content-end text-muted-ink small mt-1">
            {comment.length}/1000 characters
          </div>
        </div>

        {error && (
          <div className="th-notice th-notice-error" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  )
}
