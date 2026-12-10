export interface RatingSummary {
  averageRating: number | null;
  reviewCount: number;
}

/**
 * Computes aggregate rating (rounded to 1 decimal place, or null when 0 reviews).
 */
export function computeRatingSummary(ratings: number[]): RatingSummary {
  const reviewCount = ratings.length;
  if (reviewCount === 0) {
    return { averageRating: null, reviewCount: 0 };
  }
  const sum = ratings.reduce((acc, value) => acc + value, 0);
  const averageRating = Math.round((sum / reviewCount + Number.EPSILON) * 10) / 10;
  return { averageRating, reviewCount };
}
