import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import {
  assertCanCreateReview,
  assertCanEditReview,
  ReviewError,
  validateReviewInput,
} from '../utils/review-validation.js';

export async function createReview(input: {
  bookingId: number;
  actorId: number;
  actorRole: string;
  rating: unknown;
  comment: unknown;
}) {
  if (!Number.isInteger(input.bookingId) || input.bookingId <= 0) {
    throw new ReviewError(404, 'Booking not found.');
  }

  const booking = await prisma.booking.findUnique({
    where: { id: input.bookingId },
    select: {
      id: true,
      studentId: true,
      status: true,
      review: { select: { id: true } },
    },
  });

  if (!booking) {
    throw new ReviewError(404, 'Booking not found.');
  }

  assertCanCreateReview(booking, input.actorId, input.actorRole);

  const validation = validateReviewInput({
    rating: input.rating,
    comment: input.comment,
  });

  if (!validation.valid) {
    throw new ReviewError(400, validation.reason);
  }

  try {
    return await prisma.review.create({
      data: {
        bookingId: booking.id,
        studentId: input.actorId,
        rating: validation.rating,
        comment: validation.comment,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ReviewError(
        409,
        'You have already reviewed this lesson. Edit your existing review instead.',
      );
    }
    throw error;
  }
}

export async function updateReview(input: {
  reviewId: number;
  actorId: number;
  actorRole: string;
  rating: unknown;
  comment: unknown;
}) {
  if (!Number.isInteger(input.reviewId) || input.reviewId <= 0) {
    throw new ReviewError(404, 'Review not found.');
  }

  const existing = await prisma.review.findUnique({
    where: { id: input.reviewId },
    select: {
      id: true,
      studentId: true,
    },
  });

  if (!existing) {
    throw new ReviewError(404, 'Review not found.');
  }

  assertCanEditReview(existing, input.actorId, input.actorRole);

  const validation = validateReviewInput({
    rating: input.rating,
    comment: input.comment,
  });

  if (!validation.valid) {
    throw new ReviewError(400, validation.reason);
  }

  return prisma.review.update({
    where: { id: existing.id },
    data: {
      rating: validation.rating,
      comment: validation.comment,
    },
  });
}
