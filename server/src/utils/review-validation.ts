export class ReviewError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ReviewError';
  }
}

/**
 * Validates student review rating (integer 1..5) and comment (1..1000 trimmed chars).
 */
export function validateReviewInput(input: {
  rating: unknown;
  comment: unknown;
}): { valid: true; rating: number; comment: string } | { valid: false; reason: string } {
  if (
    typeof input.rating !== 'number' ||
    !Number.isInteger(input.rating) ||
    input.rating < 1 ||
    input.rating > 5
  ) {
    return {
      valid: false,
      reason: 'Rating must be a whole number from 1 to 5.',
    };
  }

  if (typeof input.comment !== 'string' || !input.comment.trim()) {
    return {
      valid: false,
      reason: 'Enter a written review comment.',
    };
  }

  const trimmed = input.comment.trim();
  if (trimmed.length > 1000) {
    return {
      valid: false,
      reason: 'Review comment must be 1000 characters or fewer.',
    };
  }

  return {
    valid: true,
    rating: input.rating,
    comment: trimmed,
  };
}

/**
 * Enforces permissions, booking status, and uniqueness for review creation (FR-14, BR-14).
 */
export function assertCanCreateReview(
  booking: { studentId: number; status: string; review?: unknown | null },
  actorId: number,
  actorRole: string,
): void {
  if (actorRole !== 'STUDENT') {
    throw new ReviewError(403, 'Only students can submit lesson reviews.');
  }

  if (booking.studentId !== actorId) {
    throw new ReviewError(403, 'You can only review your own bookings.');
  }

  if (booking.status !== 'COMPLETED') {
    throw new ReviewError(400, 'You can only review completed lessons.');
  }

  if (booking.review !== null && booking.review !== undefined) {
    throw new ReviewError(
      409,
      'You have already reviewed this lesson. Edit your existing review instead.',
    );
  }
}

/**
 * Enforces ownership for in-place review editing (FR-14, BR-14).
 */
export function assertCanEditReview(
  review: { studentId: number },
  actorId: number,
  actorRole: string,
): void {
  if (actorRole !== 'STUDENT') {
    throw new ReviewError(403, 'Only students can edit lesson reviews.');
  }

  if (review.studentId !== actorId) {
    throw new ReviewError(403, 'You can only edit your own reviews.');
  }
}
