import { Router, type Request, type Response } from 'express';
import { authenticate, type AuthenticatedUser } from '../middleware/auth.js';
import { createReview, updateReview } from '../services/review.service.js';
import { ReviewError } from '../utils/review-validation.js';

const router = Router();

router.use(authenticate);

function getAuthenticatedUser(res: Response): AuthenticatedUser | null {
  const user = res.locals.user as Partial<AuthenticatedUser> | undefined;
  if (
    !user ||
    !Number.isInteger(user.id) ||
    !['STUDENT', 'TUTOR', 'ADMIN'].includes(String(user.role))
  ) {
    return null;
  }
  return user as AuthenticatedUser;
}

function handleError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof ReviewError) {
    res.status(error.statusCode).json({ message: error.message });
    return;
  }
  console.error(fallbackMessage, error);
  res.status(500).json({ message: fallbackMessage });
}

// POST /api/reviews
router.post('/', async (req: Request, res: Response) => {
  const user = getAuthenticatedUser(res);
  if (!user) {
    res.status(401).json({ message: 'Authentication required.' });
    return;
  }

  const { bookingId, rating, comment } = req.body ?? {};
  if (typeof bookingId !== 'number' || !Number.isInteger(bookingId) || bookingId <= 0) {
    res.status(400).json({ message: 'Valid booking ID is required.' });
    return;
  }

  try {
    const review = await createReview({
      bookingId,
      actorId: user.id,
      actorRole: user.role,
      rating,
      comment,
    });
    res.status(201).json(review);
  } catch (error) {
    handleError(res, error, 'Unable to submit review.');
  }
});

// PUT /api/reviews/:id
router.put('/:id', async (req: Request, res: Response) => {
  const user = getAuthenticatedUser(res);
  if (!user) {
    res.status(401).json({ message: 'Authentication required.' });
    return;
  }

  const reviewId = Number(req.params.id);
  if (!Number.isInteger(reviewId) || reviewId <= 0) {
    res.status(404).json({ message: 'Review not found.' });
    return;
  }

  const { rating, comment } = req.body ?? {};

  try {
    const updated = await updateReview({
      reviewId,
      actorId: user.id,
      actorRole: user.role,
      rating,
      comment,
    });
    res.status(200).json(updated);
  } catch (error) {
    handleError(res, error, 'Unable to update review.');
  }
});

export default router;
