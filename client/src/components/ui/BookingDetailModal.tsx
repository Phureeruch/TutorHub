import { useEffect, useState } from 'react'
import { httpClient } from '../../api/httpClient'
import { ApiError, getBookingById } from '../../api/mockApi'
import { useCurrentUser, useMockApp } from '../../context/appContext'
import { useNow } from '../../hooks/useNow'
import type { Booking, CancelBookingResponse } from '../../types/types'
import { formatBytes, formatDay, formatHours, formatMoney, formatRate, formatTime, formatTimeRange } from '../../utils/format'
import { attachmentKey } from '../../utils/attachments'
import { currentRateOf, subjectNameOf, userNameOf } from '../../utils/lookups'
import { CancelBookingModal } from './CancelBookingModal'
import { Modal } from './Modal'
import { BookingStatusTags } from './PriceSnapshot'
import { ReviewModal } from './ReviewModal'

// BR-09: compare the live rate with the frozen one instead of repeating the price.
function rateNow(current: number | null, snapshot: number): string {
  if (current === null) return 'Not available'
  if (current === snapshot) return `${formatRate(current)} (unchanged)`
  return `${formatRate(current)}. This booking keeps ${formatRate(snapshot)}.`
}

interface BookingDetailModalProps {
  bookingId: number
  onClose(): void
  onCancelled?(response: CancelBookingResponse): void
}

/** FR-11: one booking in full, fetched through the same ownership check as GET /api/bookings/:id. */
export function BookingDetailModal({ bookingId, onClose, onCancelled }: BookingDetailModalProps) {
  const user = useCurrentUser()
  const { mode, db, fetchBookingById } = useMockApp()
  const now = useNow()
  const [apiBooking, setApiBooking] = useState<Booking | null>(() =>
    mode === 'api' ? (db.bookings.find((b) => b.id === bookingId) ?? null) : null,
  )
  const [apiError, setApiError] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [editingReview, setEditingReview] = useState(false)

  useEffect(() => {
    if (mode !== 'api') return
    let active = true
    void fetchBookingById(bookingId)
      .then((loaded) => {
        if (!active) return
        setApiBooking(loaded)
        setApiError(null)
      })
      .catch((err) => {
        if (!active) return
        setApiError(err instanceof ApiError ? err.message : 'This booking could not be loaded.')
      })
    return () => {
      active = false
    }
  }, [mode, bookingId, fetchBookingById])

  let booking: Booking | null = null
  let loadError: string | null = apiError

  if (mode === 'mock') {
    try {
      booking = getBookingById(db, user, bookingId)
    } catch (err) {
      loadError = err instanceof ApiError ? err.message : 'This booking could not be loaded.'
    }
  } else {
    booking = apiBooking
  }

  if (loadError || !booking) {
    return (
      <Modal title="Booking details" onClose={onClose}>
        {loadError ? (
          <div className="th-notice th-notice-error" role="alert">
            {loadError}
          </div>
        ) : (
          <p className="text-muted-ink mb-0">Loading booking details…</p>
        )}
      </Modal>
    )
  }

  const handleDownload = async (attachmentId: number, fileName: string) => {
    setDownloadError(null)
    try {
      await httpClient.downloadAttachment(attachmentId, fileName)
    } catch (err) {
      setDownloadError(err instanceof ApiError ? err.message : 'Could not download this file.')
    }
  }

  const canCancel =
    booking.status === 'CONFIRMED' &&
    new Date(booking.startTime).getTime() > now.getTime() &&
    ((user.role === 'STUDENT' && booking.studentId === user.id) ||
      (user.role === 'TUTOR' && booking.tutorId === user.id))

  if (confirmingCancel) {
    return (
      <CancelBookingModal
        booking={booking}
        onClose={() => setConfirmingCancel(false)}
        onCancelled={(res) => {
          setApiBooking(res.booking)
          setConfirmingCancel(false)
          onCancelled?.(res)
        }}
      />
    )
  }

  if (editingReview) {
    return (
      <ReviewModal
        booking={booking}
        existingReview={booking.review}
        onClose={() => setEditingReview(false)}
        onSaved={(saved) => {
          setApiBooking((prev) => (prev ? { ...prev, review: saved } : prev))
          setEditingReview(false)
        }}
      />
    )
  }

  return (
    <Modal
      title={`Booking #${booking.id}`}
      onClose={onClose}
      footer={
        <>
          {canCancel && (
            <button
              type="button"
              className="btn btn-danger-soft me-auto"
              onClick={() => setConfirmingCancel(true)}
            >
              {user.role === 'TUTOR' ? 'Cancel appointment' : 'Cancel booking'}
            </button>
          )}
          {user.role === 'STUDENT' && booking.studentId === user.id && booking.status === 'COMPLETED' && (
            <button
              type="button"
              className="btn btn-outline-ink me-auto"
              onClick={() => setEditingReview(true)}
            >
              {booking.review ? 'Edit review' : 'Write a review'}
            </button>
          )}
          <button type="button" className="btn btn-outline-ink" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <dl className="th-detail">
        <dt>Subject</dt>
        <dd>{subjectNameOf(db, booking.subjectId, booking.subject)}</dd>
        <dt>Student</dt>
        <dd>{userNameOf(db, booking.studentId, booking.student)}</dd>
        <dt>Tutor</dt>
        <dd>{userNameOf(db, booking.tutorId, booking.tutor)}</dd>
        <dt>When</dt>
        <dd>
          {formatDay(booking.startTime)}, {formatTimeRange(booking.startTime, booking.endTime)}
        </dd>
        <dt>Length</dt>
        <dd>{formatHours(booking.durationHours)}</dd>
        <dt>Rate at booking</dt>
        <dd>{formatRate(booking.hourlyPriceSnapshot)}</dd>
        <dt>Total paid</dt>
        <dd>{formatMoney(booking.totalPrice)}</dd>
        <dt>Tutor&rsquo;s rate now</dt>
        <dd>
          {rateNow(
            currentRateOf(db, booking.tutorId, booking.subjectId, booking.currentHourlyPrice),
            booking.hourlyPriceSnapshot,
          )}
        </dd>
        <dt>Status</dt>
        <dd>
          <BookingStatusTags booking={booking} />
        </dd>
        {booking.status === 'CANCELLED' && (
          <>
            <dt>Cancelled by</dt>
            <dd>
              {booking.cancelledBy === 'TUTOR' ? 'Tutor' : 'Student'}
              {booking.cancelledAt ? ` (${formatDay(booking.cancelledAt)}, ${formatTime(booking.cancelledAt)})` : ''}
            </dd>
            <dt>Refund</dt>
            <dd>
              {booking.refundPercentage ?? 0}% ({formatMoney(booking.refundAmount ?? 0)})
            </dd>
          </>
        )}
        {booking.status === 'COMPLETED' && booking.lessonSummary && (
          <>
            <dt>Lesson notes &amp; homework</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{booking.lessonSummary}</dd>
          </>
        )}
        {booking.status === 'COMPLETED' && booking.review && (
          <>
            <dt>Student review</dt>
            <dd>
              <div>
                {'★'.repeat(booking.review.rating)}
                {'☆'.repeat(5 - booking.review.rating)} ({booking.review.rating}/5)
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{booking.review.comment}</div>
            </dd>
          </>
        )}
        <dt>Student notes</dt>
        <dd>{booking.notes ?? 'None'}</dd>
        <dt>Lecture files</dt>
        <dd>
          {booking.attachments.length === 0 ? (
            'None'
          ) : (
            <ul className="th-detail-files">
              {booking.attachments.map((f) => (
                <li key={f.id ?? attachmentKey(f)}>
                  {f.name} <span className="text-muted-ink small">{formatBytes(f.size)}</span>
                  {mode === 'api' && f.id !== undefined && (
                    <button
                      type="button"
                      className="btn-link-ink small ms-2"
                      onClick={() => void handleDownload(f.id!, f.name)}
                    >
                      Download
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {downloadError && (
            <div className="th-notice th-notice-error mt-2" role="alert">
              {downloadError}
            </div>
          )}
        </dd>
        <dt>Confirmed</dt>
        <dd>
          {formatDay(booking.createdAt)}, {formatTime(booking.createdAt)}
        </dd>
      </dl>
    </Modal>
  )
}
