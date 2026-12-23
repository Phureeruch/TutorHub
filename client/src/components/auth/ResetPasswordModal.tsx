import { useState, type FormEvent } from 'react'
import { ApiError, MIN_PASSWORD_LENGTH } from '../../api/mockApi'
import { useMockApp } from '../../context/appContext'
import { Modal } from '../ui/Modal'
import { PasswordInput } from '../ui/PasswordInput'

interface ResetPasswordModalProps {
  initialEmail: string
  initialToken?: string
  onClose(): void
  onReset(): void
}

type ResetStep = 'request' | 'confirm'

/** Two-step verified password reset: request a reset link, then submit the single-use token. */
export function ResetPasswordModal({
  initialEmail,
  initialToken = '',
  onClose,
  onReset,
}: ResetPasswordModalProps) {
  const { requestPasswordReset, resetPassword } = useMockApp()
  const [step, setStep] = useState<ResetStep>(initialToken ? 'confirm' : 'request')
  const [email, setEmail] = useState(initialEmail)
  const [token, setToken] = useState(initialToken)
  const [password, setPassword] = useState('')
  const [info, setInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfo(null)
    setSubmitting(true)
    try {
      const message = await requestPasswordReset(email)
      setInfo(message)
      setStep('confirm')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not request a password reset.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleConfirmSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await resetPassword(token, password)
      onReset()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reset the password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="Reset your password"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline-ink" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="submit"
            form={step === 'request' ? 'reset-request-form' : 'reset-confirm-form'}
            className="btn btn-ink"
            disabled={submitting}
          >
            {step === 'request' ? 'Send reset link' : 'Reset password'}
          </button>
        </>
      }
    >
      {step === 'request' ? (
        <form id="reset-request-form" onSubmit={handleRequestSubmit} noValidate>
          <p className="text-muted-ink">
            Enter your email address. If an account exists, we will send a single-use reset link.
          </p>
          <div className="mb-3">
            <label className="form-label" htmlFor="reset-email">
              Email
            </label>
            <input
              id="reset-email"
              type="email"
              className="form-control"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <button
            type="button"
            className="btn-link-ink small"
            onClick={() => {
              setError(null)
              setStep('confirm')
            }}
          >
            Already have a reset token?
          </button>
        </form>
      ) : (
        <form id="reset-confirm-form" onSubmit={handleConfirmSubmit} noValidate>
          {info && (
            <div className="th-notice th-notice-success mb-3" role="status">
              {info}
            </div>
          )}
          <p className="text-muted-ink">
            Paste the reset token from your email and choose a new password.
          </p>
          <div className="mb-3">
            <label className="form-label" htmlFor="reset-token">
              Reset token
            </label>
            <input
              id="reset-token"
              type="text"
              className="form-control"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </div>
          <div className="mb-2">
            <label className="form-label" htmlFor="reset-password">
              New password
            </label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="reset-password-hint"
              required
            />
            <div id="reset-password-hint" className="form-text">
              At least {MIN_PASSWORD_LENGTH} characters.
            </div>
          </div>
          <button
            type="button"
            className="btn-link-ink small mt-2"
            onClick={() => {
              setError(null)
              setInfo(null)
              setStep('request')
            }}
          >
            Request a new reset link
          </button>
        </form>
      )}
      {error && (
        <div className="th-notice th-notice-error mt-3" role="alert">
          {error}
        </div>
      )}
    </Modal>
  )
}
