import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, test } from 'node:test';
import { config } from 'dotenv';
import bcrypt from 'bcrypt';

config();

const configuredUrl = process.env.DATABASE_URL;
if (!configuredUrl) throw new Error('DATABASE_URL is not configured');

const databaseUrl = new URL(configuredUrl);
if (!['/tutorhub', '/tutorhub_test'].includes(databaseUrl.pathname)) {
  throw new Error('Unexpected database name. Test execution stopped.');
}
databaseUrl.pathname = '/tutorhub_test';
process.env.DATABASE_URL = databaseUrl.toString();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'tutor-ratings-integration-test-secret';

const { prisma } = await import('../src/lib/prisma.js');
const { app } = await import('../src/server.js');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';

const userIds: number[] = [];
const subjectIds: number[] = [];
const tutorProfileIds: number[] = [];
const bookingIds: number[] = [];

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  if (bookingIds.length > 0) {
    await prisma.review.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
    bookingIds.length = 0;
  }
  if (tutorProfileIds.length > 0) {
    await prisma.tutorSubject.deleteMany({ where: { tutorProfileId: { in: tutorProfileIds } } });
    await prisma.tutorProfile.deleteMany({ where: { id: { in: tutorProfileIds } } });
    tutorProfileIds.length = 0;
  }
  if (subjectIds.length > 0) {
    await prisma.subject.deleteMany({ where: { id: { in: subjectIds } } });
    subjectIds.length = 0;
  }
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    userIds.length = 0;
  }
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await prisma.$disconnect();
});

async function seedUser(role: 'STUDENT' | 'TUTOR', approved = true) {
  const password = 'Password123!';
  const user = await prisma.user.create({
    data: {
      email: `rate-${role.toLowerCase()}-${randomUUID()}@test.com`,
      password: await bcrypt.hash(password, 4),
      name: `${role} ${randomUUID().slice(0, 4)}`,
      role,
      isEmailVerified: true,
      isApproved: approved,
    },
  });
  userIds.push(user.id);
  return { user, password };
}

test('F-18 HTTP API: GET /api/tutors/:id/reviews and ratingSummary on GET /api/availability (STS-18.2, STS-18.3)', async () => {
  const { user: student } = await seedUser('STUDENT', false);
  const { user: tutor } = await seedUser('TUTOR', true);
  const { user: zeroReviewTutor } = await seedUser('TUTOR', true);
  const { user: unapprovedTutor } = await seedUser('TUTOR', false);

  const profile1 = await prisma.tutorProfile.create({ data: { userId: tutor.id } });
  const profile2 = await prisma.tutorProfile.create({ data: { userId: zeroReviewTutor.id } });
  tutorProfileIds.push(profile1.id, profile2.id);

  const subject = await prisma.subject.create({ data: { name: `Ratings Subj ${randomUUID()}` } });
  subjectIds.push(subject.id);

  await prisma.tutorSubject.create({
    data: {
      tutorProfileId: profile1.id,
      subjectId: subject.id,
      hourlyPrice: '400.00',
      levels: ['UNDERGRADUATE'],
      topics: 'Aggregate rating verification',
    },
  });

  const availStart = new Date(Date.now() + 48 * 60 * 60 * 1000);
  availStart.setMinutes(0, 0, 0);
  const avail = await prisma.availability.create({
    data: {
      tutorId: tutor.id,
      startTime: availStart,
      endTime: new Date(availStart.getTime() + 2 * 60 * 60 * 1000),
    },
  });

  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);

  const b1 = await prisma.booking.create({
    data: {
      studentId: student.id,
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: start,
      endTime: end,
      durationHours: 1,
      hourlyPriceSnapshot: 400,
      totalPrice: 400,
      status: 'COMPLETED',
    },
  });
  const b2 = await prisma.booking.create({
    data: {
      studentId: student.id,
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: new Date(start.getTime() + 2 * 60 * 60 * 1000),
      endTime: new Date(end.getTime() + 2 * 60 * 60 * 1000),
      durationHours: 1,
      hourlyPriceSnapshot: 400,
      totalPrice: 400,
      status: 'COMPLETED',
    },
  });
  bookingIds.push(b1.id, b2.id);

  await prisma.review.create({
    data: { bookingId: b1.id, studentId: student.id, rating: 5, comment: 'Great!' },
  });
  const r2 = await prisma.review.create({
    data: { bookingId: b2.id, studentId: student.id, rating: 3, comment: 'Good!' },
  });

  // STS-18.2: averageRating = 4, reviewCount = 2
  const res1 = await fetch(`${baseUrl}/api/tutors/${tutor.id}/reviews`);
  assert.equal(res1.status, 200);
  const body1 = (await res1.json()) as {
    tutorId: number;
    averageRating: number | null;
    reviewCount: number;
    reviews: { studentName: string; studentEmail?: string }[];
  };
  assert.equal(body1.tutorId, tutor.id);
  assert.equal(body1.averageRating, 4);
  assert.equal(body1.reviewCount, 2);
  assert.equal(body1.reviews[0]?.studentName, student.name);
  assert.equal(body1.reviews[0]?.studentEmail, undefined);

  // Edit review 3 -> 4 and verify average becomes 4.5
  await prisma.review.update({ where: { id: r2.id }, data: { rating: 4 } });
  const res2 = await fetch(`${baseUrl}/api/tutors/${tutor.id}/reviews`);
  const body2 = (await res2.json()) as { averageRating: number | null; reviewCount: number };
  assert.equal(body2.averageRating, 4.5);
  assert.equal(body2.reviewCount, 2);

  // STS-18.3: Zero-review tutor -> null/0; unapproved -> 404
  const zeroRes = await fetch(`${baseUrl}/api/tutors/${zeroReviewTutor.id}/reviews`);
  assert.equal(zeroRes.status, 200);
  const zeroBody = (await zeroRes.json()) as { averageRating: number | null; reviewCount: number; reviews: unknown[] };
  assert.equal(zeroBody.averageRating, null);
  assert.equal(zeroBody.reviewCount, 0);
  assert.deepEqual(zeroBody.reviews, []);

  const unapprovedRes = await fetch(`${baseUrl}/api/tutors/${unapprovedTutor.id}/reviews`);
  assert.equal(unapprovedRes.status, 404);

  // Verify GET /api/availability includes ratingSummary on tutor listing
  const availabilityRes = await fetch(`${baseUrl}/api/availability?tutorId=${tutor.id}`);
  assert.equal(availabilityRes.status, 200);
  const listings = (await availabilityRes.json()) as {
    user: { id: number };
    ratingSummary?: { averageRating: number | null; reviewCount: number };
  }[];
  const tutorListing = listings.find((entry) => entry.user.id === tutor.id);
  assert.ok(tutorListing);
  assert.deepEqual(tutorListing.ratingSummary, {
    averageRating: 4.5,
    reviewCount: 2,
  });

  await prisma.availability.delete({ where: { id: avail.id } });
});
