import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  validateReviewInput,
  assertCanCreateReview,
  assertCanEditReview,
} from '../src/utils/review-validation.js';

describe('validateReviewInput (FR-14, BR-14, AC-17.1, STS-17.3)', () => {
  it('accepts integer rating 1..5 and trims valid comment', () => {
    const result = validateReviewInput({
      rating: 5,
      comment: '  Great explanation and clear examples!  ',
    });
    assert.deepEqual(result, {
      valid: true,
      rating: 5,
      comment: 'Great explanation and clear examples!',
    });
  });

  it('accepts boundary comment lengths (1 char and 1000 chars)', () => {
    const minResult = validateReviewInput({ rating: 1, comment: 'A' });
    assert.equal(minResult.valid, true);
    const maxResult = validateReviewInput({ rating: 5, comment: 'X'.repeat(1000) });
    assert.equal(maxResult.valid, true);
  });

  it('rejects non-integer or out-of-range ratings (0, 6, 4.5, NaN)', () => {
    for (const rating of [0, 6, -1, 4.5, NaN, '5', null, undefined]) {
      const result = validateReviewInput({ rating, comment: 'Good lesson' });
      assert.deepEqual(result, {
        valid: false,
        reason: 'Rating must be a whole number from 1 to 5.',
      });
    }
  });

  it('rejects blank, missing, or non-string comment', () => {
    for (const comment of ['', '   \n\t ', null, undefined, 123]) {
      const result = validateReviewInput({ rating: 4, comment });
      assert.deepEqual(result, {
        valid: false,
        reason: 'Enter a written review comment.',
      });
    }
  });

  it('rejects comment longer than 1000 characters', () => {
    const result = validateReviewInput({ rating: 4, comment: 'Y'.repeat(1001) });
    assert.deepEqual(result, {
      valid: false,
      reason: 'Review comment must be 1000 characters or fewer.',
    });
  });
});

describe('assertCanCreateReview (FR-14, BR-14, AC-17.2, AC-17.3, AC-17.5, STS-17.1, STS-17.2, STS-17.5)', () => {
  const completedBooking = { studentId: 10, status: 'COMPLETED', review: null };

  it('allows owning student to review a COMPLETED booking with no existing review', () => {
    assert.doesNotThrow(() => {
      assertCanCreateReview(completedBooking, 10, 'STUDENT');
    });
  });

  it('rejects non-student roles (TUTOR, ADMIN) with 403 Forbidden', () => {
    assert.throws(
      () => assertCanCreateReview(completedBooking, 10, 'TUTOR'),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
    assert.throws(
      () => assertCanCreateReview(completedBooking, 10, 'ADMIN'),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
  });

  it('rejects another student who does not own the booking with 403 Forbidden', () => {
    assert.throws(
      () => assertCanCreateReview(completedBooking, 99, 'STUDENT'),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
  });

  it('rejects CONFIRMED or CANCELLED bookings with 400 Bad Request', () => {
    assert.throws(
      () => assertCanCreateReview({ studentId: 10, status: 'CONFIRMED', review: null }, 10, 'STUDENT'),
      (err: { statusCode?: number; message?: string }) =>
        err.statusCode === 400 && /only review completed lessons/i.test(err.message ?? ''),
    );
    assert.throws(
      () => assertCanCreateReview({ studentId: 10, status: 'CANCELLED', review: null }, 10, 'STUDENT'),
      (err: { statusCode?: number; message?: string }) =>
        err.statusCode === 400 && /only review completed lessons/i.test(err.message ?? ''),
    );
  });

  it('rejects duplicate review for the same booking with 409 Conflict', () => {
    assert.throws(
      () => assertCanCreateReview({ studentId: 10, status: 'COMPLETED', review: { id: 1 } }, 10, 'STUDENT'),
      (err: { statusCode?: number; message?: string }) =>
        err.statusCode === 409 && /already reviewed/i.test(err.message ?? ''),
    );
  });
});

describe('assertCanEditReview (FR-14, BR-14, AC-17.4, AC-17.5, STS-17.4, STS-17.5)', () => {
  const review = { studentId: 10 };

  it('allows review owner student to edit their review', () => {
    assert.doesNotThrow(() => {
      assertCanEditReview(review, 10, 'STUDENT');
    });
  });

  it('rejects non-owner student or non-student roles with 403 Forbidden', () => {
    assert.throws(
      () => assertCanEditReview(review, 99, 'STUDENT'),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
    assert.throws(
      () => assertCanEditReview(review, 10, 'TUTOR'),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
  });
});
