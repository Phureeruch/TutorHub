import { calculateBookingPrice } from './price-calculation.js';

export interface DemoAvailabilitySeed {
  email: 'alice@tutorhub.dev' | 'bob@tutorhub.dev';
  startTime: Date;
  endTime: Date;
}

export interface DemoConfirmedBookingSeed {
  studentEmail: 'charlie@tutorhub.dev';
  tutorEmail: 'alice@tutorhub.dev' | 'bob@tutorhub.dev';
  subjectName: string;
  startTime: Date;
  endTime: Date;
  durationHours: number;
  hourlyPriceSnapshot: number;
  totalPrice: number;
  notes: string;
}

export interface DemoCompletedBookingSeed {
  studentEmail: 'charlie@tutorhub.dev';
  tutorEmail: 'alice@tutorhub.dev';
  subjectName: 'Data Structures';
  startTime: Date;
  endTime: Date;
  durationHours: number;
  hourlyPriceSnapshot: number;
  totalPrice: number;
  status: 'COMPLETED';
  notes: string;
  lessonSummary: string;
  candidateWindows: { startTime: Date; endTime: Date }[];
}

export interface DemoReviewSeed {
  rating: number;
  comment: string;
}

export interface DemoSeedPlan {
  availabilities: DemoAvailabilitySeed[];
  confirmedBookings: DemoConfirmedBookingSeed[];
  completedBooking: DemoCompletedBookingSeed;
  sampleReview: DemoReviewSeed;
}

function at(now: Date, dayOffset: number, hours: number, minutes = 0): Date {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + dayOffset,
    hours,
    minutes,
  );
}

/**
 * Builds deterministic relative demo availability windows, future confirmed
 * bookings, and a completed lesson + review for F-19 / SRS §9.2.
 */
export function buildCompletedDemoSeedPlan(now: Date): DemoSeedPlan {
  const availabilities: DemoAvailabilitySeed[] = [
    { email: 'alice@tutorhub.dev', startTime: at(now, 1, 9, 30), endTime: at(now, 1, 12, 30) },
    { email: 'alice@tutorhub.dev', startTime: at(now, 2, 13, 0), endTime: at(now, 2, 14, 0) },
    { email: 'alice@tutorhub.dev', startTime: at(now, 2, 15, 0), endTime: at(now, 2, 17, 0) },
    { email: 'alice@tutorhub.dev', startTime: at(now, 3, 10, 0), endTime: at(now, 3, 13, 0) },
    { email: 'alice@tutorhub.dev', startTime: at(now, 5, 14, 0), endTime: at(now, 5, 17, 0) },
    { email: 'bob@tutorhub.dev', startTime: at(now, 1, 10, 0), endTime: at(now, 1, 12, 0) },
    { email: 'bob@tutorhub.dev', startTime: at(now, 2, 13, 30), endTime: at(now, 2, 16, 30) },
    { email: 'bob@tutorhub.dev', startTime: at(now, 3, 9, 30), endTime: at(now, 3, 12, 30) },
    { email: 'bob@tutorhub.dev', startTime: at(now, 4, 9, 0), endTime: at(now, 4, 10, 0) },
    { email: 'bob@tutorhub.dev', startTime: at(now, 4, 12, 0), endTime: at(now, 4, 13, 0) },
  ];

  const confirmedBookings: DemoConfirmedBookingSeed[] = [
    {
      studentEmail: 'charlie@tutorhub.dev',
      tutorEmail: 'alice@tutorhub.dev',
      subjectName: 'Python Basics',
      startTime: at(now, 2, 14, 0),
      endTime: at(now, 2, 15, 0),
      durationHours: 1,
      hourlyPriceSnapshot: 400,
      totalPrice: calculateBookingPrice({ hourlyPrice: 400, durationHours: 1 }).totalPrice,
      notes: 'Loops and list comprehensions, please.',
    },
    {
      studentEmail: 'charlie@tutorhub.dev',
      tutorEmail: 'bob@tutorhub.dev',
      subjectName: 'Calculus I',
      startTime: at(now, 4, 10, 0),
      endTime: at(now, 4, 12, 0),
      durationHours: 2,
      hourlyPriceSnapshot: 300,
      totalPrice: calculateBookingPrice({ hourlyPrice: 300, durationHours: 2 }).totalPrice,
      notes: 'Limits and derivatives before the midterm.',
    },
  ];

  const primaryCompletedWindow = {
    startTime: at(now, -1, 10, 0),
    endTime: at(now, -1, 12, 0),
  };
  const candidateWindows = [
    primaryCompletedWindow,
    ...[-2, -3, -7].map((offset) => ({
      startTime: at(now, offset, 10, 0),
      endTime: at(now, offset, 12, 0),
    })),
  ];

  const completedBooking: DemoCompletedBookingSeed = {
    studentEmail: 'charlie@tutorhub.dev',
    tutorEmail: 'alice@tutorhub.dev',
    subjectName: 'Data Structures',
    startTime: primaryCompletedWindow.startTime,
    endTime: primaryCompletedWindow.endTime,
    durationHours: 2,
    hourlyPriceSnapshot: 450,
    totalPrice: calculateBookingPrice({ hourlyPrice: 450, durationHours: 2 }).totalPrice,
    status: 'COMPLETED',
    notes: 'Binary search trees and recursion walkthrough.',
    lessonSummary:
      'Covered BST insertion, deletion, and recursive traversal complexity. Homework: solve practice tree problems 1-4.',
    candidateWindows,
  };

  const sampleReview: DemoReviewSeed = {
    rating: 5,
    comment:
      'Alice walked through binary search tree edge cases step by step and helped me debug recursion cleanly.',
  };

  return {
    availabilities,
    confirmedBookings,
    completedBooking,
    sampleReview,
  };
}
