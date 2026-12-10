import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeRatingSummary } from '../src/utils/tutor-ratings.js';

describe('computeRatingSummary (FR-15, AC-18.1, AC-18.2, STS-18.1)', () => {
  it('returns null averageRating and 0 reviewCount when there are no reviews', () => {
    assert.deepEqual(computeRatingSummary([]), {
      averageRating: null,
      reviewCount: 0,
    });
  });

  it('returns exact rating for a single review', () => {
    assert.deepEqual(computeRatingSummary([5]), {
      averageRating: 5,
      reviewCount: 1,
    });
  });

  it('rounds averageRating to 1 decimal place for multiple reviews', () => {
    assert.deepEqual(computeRatingSummary([5, 4, 4]), {
      averageRating: 4.3,
      reviewCount: 3,
    });
    assert.deepEqual(computeRatingSummary([5, 3]), {
      averageRating: 4,
      reviewCount: 2,
    });
    assert.deepEqual(computeRatingSummary([5, 4]), {
      averageRating: 4.5,
      reviewCount: 2,
    });
  });
});
