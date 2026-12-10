import { useEffect, useState } from 'react'
import { ApiError } from '../../api/mockApi'
import { useMockApp } from '../../context/appContext'
import type { TutorReviewsResponse } from '../../types/types'
import { formatDay } from '../../utils/format'
import { Modal } from './Modal'

interface TutorReviewsModalProps {
  tutorId: number
  tutorName: string
  onClose(): void
}

export function TutorReviewsModal({ tutorId, tutorName, onClose }: TutorReviewsModalProps) {
  const { getTutorReviews } = useMockApp()
  const [data, setData] = useState<TutorReviewsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void getTutorReviews(tutorId)
      .then((res) => {
        if (!active) return
        setData(res)
        setError(null)
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof ApiError ? err.message : 'Unable to load tutor reviews.')
      })
    return () => {
      active = false
    }
  }, [tutorId, getTutorReviews])

  return (
    <Modal title={`Reviews for ${tutorName}`} onClose={onClose}>
      {error ? (
        <div className="th-notice th-notice-error" role="alert">
          {error}
        </div>
      ) : !data ? (
        <p className="text-muted-ink mb-0">Loading reviews…</p>
      ) : data.reviewCount === 0 ? (
        <p className="text-muted-ink mb-0">No reviews yet.</p>
      ) : (
        <div className="d-flex flex-column gap-3">
          <div className="d-flex align-items-center gap-2">
            <strong className="h4 mb-0">★ {data.averageRating?.toFixed(1)}</strong>
            <span className="text-muted-ink">
              ({data.reviewCount} {data.reviewCount === 1 ? 'review' : 'reviews'})
            </span>
          </div>
          <ul className="list-unstyled d-flex flex-column gap-2 mb-0">
            {data.reviews.map((rev) => (
              <li key={rev.id} className="p-3 rounded border bg-white">
                <div className="d-flex justify-content-between align-items-center mb-1">
                  <strong>
                    {rev.studentName} · <span className="text-muted-ink fw-normal">{rev.subjectName}</span>
                  </strong>
                  <span className="small text-muted-ink">{formatDay(rev.updatedAt)}</span>
                </div>
                <div className="small mb-1">
                  {'★'.repeat(rev.rating)}
                  {'☆'.repeat(5 - rev.rating)} ({rev.rating}/5)
                </div>
                <p className="mb-0 small text-muted-ink" style={{ whiteSpace: 'pre-wrap' }}>
                  {rev.comment}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}
