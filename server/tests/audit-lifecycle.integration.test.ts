import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, test } from 'node:test';
import { config } from 'dotenv';
import bcrypt from 'bcrypt';
import { calculateRetainedRevenue } from '../src/utils/admin-metrics.js';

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
process.env.JWT_SECRET ??= 'audit-lifecycle-integration-test-secret';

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
  await prisma.rateLimitBucket.deleteMany();
  if (bookingIds.length > 0) {
    await prisma.review.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
    bookingIds.length = 0;
  }
  if (userIds.length > 0) {
    await prisma.availability.deleteMany({ where: { tutorId: { in: userIds } } });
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

async function seedUser(role: 'STUDENT' | 'TUTOR' | 'ADMIN') {
  const password = 'Password123!';
  const user = await prisma.user.create({
    data: {
      email: `audit-${role.toLowerCase()}-${randomUUID()}@test.com`,
      password: await bcrypt.hash(password, 4),
      name: `Audit ${role}`,
      role,
      isEmailVerified: true,
      isApproved: true,
    },
  });
  userIds.push(user.id);
  return { user, password };
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

async function apiJson<T>(path: string, options: RequestInit & { token?: string } = {}) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

function futureWholeHour(hoursAhead: number): Date {
  const target = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
  target.setMinutes(0, 0, 0);
  return target;
}

test('F-19 Historical Records Audit: full lifecycle persistence, zero hard-deletes & Admin summary (STS-19.1, AC-19.1, BR-15)', async () => {
  const { user: student, password: studentPwd } = await seedUser('STUDENT');
  const { user: tutor, password: tutorPwd } = await seedUser('TUTOR');
  const { user: admin, password: adminPwd } = await seedUser('ADMIN');

  const profile = await prisma.tutorProfile.create({ data: { userId: tutor.id, bio: 'Audit tutor' } });
  tutorProfileIds.push(profile.id);

  const subject = await prisma.subject.create({ data: { name: `Audit Subj ${randomUUID()}` } });
  subjectIds.push(subject.id);

  await prisma.tutorSubject.create({
    data: {
      tutorProfileId: profile.id,
      subjectId: subject.id,
      hourlyPrice: '400.00',
      levels: ['UNDERGRADUATE'],
      topics: 'Full lifecycle audit',
    },
  });

  const [studentToken, tutorToken, adminToken] = await Promise.all([
    loginAs(student.email, studentPwd),
    loginAs(tutor.email, tutorPwd),
    loginAs(admin.email, adminPwd),
  ]);

  // Place 3 bookings on separate future days (+26h, +50h, +75h) to satisfy 8h daily cap and hit exact refund tiers
  const s1Start = futureWholeHour(26);
  const s1End = new Date(s1Start.getTime() + 1 * 60 * 60 * 1000);

  const s2Start = futureWholeHour(50); // [24h, 72h) -> 50% student refund
  const s2End = new Date(s2Start.getTime() + 2 * 60 * 60 * 1000);

  const s3Start = futureWholeHour(75);
  const s3End = new Date(s3Start.getTime() + 1 * 60 * 60 * 1000);

  for (const [startTime, endTime] of [
    [s1Start, s1End],
    [s2Start, s2End],
    [s3Start, s3End],
  ] as const) {
    const availRes = await apiJson('/api/tutor/availability', {
      method: 'POST',
      token: tutorToken,
      body: JSON.stringify({
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
      }),
    });
    assert.equal(availRes.status, 201);
  }

  // Booking 1: create -> complete -> review -> edit review
  const b1Res = await apiJson<{ id: number; totalPrice: number }>('/api/bookings', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: s1Start.toISOString(),
      durationHours: 1,
      notes: 'Audit lesson 1',
    }),
  });
  assert.equal(b1Res.status, 201);
  bookingIds.push(b1Res.body.id);

  const completeRes = await apiJson(`/api/bookings/${b1Res.body.id}/complete`, {
    method: 'PATCH',
    token: tutorToken,
    body: JSON.stringify({ lessonSummary: 'Covered audit trails. Homework: Ex 1-3.' }),
  });
  assert.equal(completeRes.status, 200);

  const createReviewRes = await apiJson<{ id: number; createdAt: string; updatedAt: string }>('/api/reviews', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      bookingId: b1Res.body.id,
      rating: 4,
      comment: 'Helpful session',
    }),
  });
  assert.equal(createReviewRes.status, 201);

  await new Promise((resolve) => setTimeout(resolve, 15));

  const editReviewRes = await apiJson<{ id: number; rating: number; comment: string; createdAt: string; updatedAt: string }>(
    `/api/reviews/${createReviewRes.body.id}`,
    {
      method: 'PUT',
      token: studentToken,
      body: JSON.stringify({
        rating: 5,
        comment: 'Updated after acing quiz!',
      }),
    },
  );
  assert.equal(editReviewRes.status, 200);
  assert.equal(editReviewRes.body.rating, 5);
  assert.ok(
    new Date(editReviewRes.body.updatedAt).getTime() > new Date(editReviewRes.body.createdAt).getTime(),
  );

  // Booking 2: 2h bundle (400 * 2 * 0.95 = 760) -> student cancels at ~50h (50% refund = 380)
  const b2Res = await apiJson<{ id: number; totalPrice: number; hourlyPriceSnapshot: number }>('/api/bookings', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: s2Start.toISOString(),
      durationHours: 2,
      notes: 'Audit lesson 2 (50% refund)',
    }),
  });
  assert.equal(b2Res.status, 201);
  bookingIds.push(b2Res.body.id);
  assert.equal(b2Res.body.hourlyPriceSnapshot, 400);
  assert.equal(b2Res.body.totalPrice, 760);

  const studentCancelRes = await apiJson<{
    booking: { status: string; cancelledBy: string; refundPercentage: number; refundAmount: number; paymentStatus: string };
  }>(`/api/bookings/${b2Res.body.id}/cancel`, {
    method: 'PATCH',
    token: studentToken,
  });
  assert.equal(studentCancelRes.status, 200);
  assert.equal(studentCancelRes.body.booking.status, 'CANCELLED');
  assert.equal(studentCancelRes.body.booking.cancelledBy, 'STUDENT');
  assert.equal(studentCancelRes.body.booking.refundPercentage, 50);
  assert.equal(studentCancelRes.body.booking.refundAmount, 380);
  assert.equal(studentCancelRes.body.booking.paymentStatus, 'REFUNDED_PARTIAL');

  // Booking 3: 1h (400) -> tutor cancels (100% refund = 400)
  const b3Res = await apiJson<{ id: number; totalPrice: number }>('/api/bookings', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: s3Start.toISOString(),
      durationHours: 1,
      notes: 'Audit lesson 3 (tutor cancel)',
    }),
  });
  assert.equal(b3Res.status, 201);
  bookingIds.push(b3Res.body.id);

  const tutorCancelRes = await apiJson<{
    booking: { status: string; cancelledBy: string; refundPercentage: number; refundAmount: number; paymentStatus: string };
  }>(`/api/bookings/${b3Res.body.id}/cancel`, {
    method: 'PATCH',
    token: tutorToken,
  });
  assert.equal(tutorCancelRes.status, 200);
  assert.equal(tutorCancelRes.body.booking.status, 'CANCELLED');
  assert.equal(tutorCancelRes.body.booking.cancelledBy, 'TUTOR');
  assert.equal(tutorCancelRes.body.booking.refundPercentage, 100);
  assert.equal(tutorCancelRes.body.booking.refundAmount, 400);
  assert.equal(tutorCancelRes.body.booking.paymentStatus, 'REFUNDED_FULL');

  // BR-15: Confirm zero hard-delete endpoints remove historical Booking or Review rows
  for (const token of [studentToken, tutorToken, adminToken]) {
    const delBooking = await fetch(`${baseUrl}/api/bookings/${b1Res.body.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delBooking.status, 404);

    const delReview = await fetch(`${baseUrl}/api/reviews/${createReviewRes.body.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delReview.status, 404);
  }

  // Verify PostgreSQL & Admin GET /api/bookings + GET /api/admin/summary preserve all audit fields
  const [dbBookings, adminBookingsRes, adminSummaryRes, tutorReviewsRes] = await Promise.all([
    prisma.booking.findMany({
      where: { id: { in: [b1Res.body.id, b2Res.body.id, b3Res.body.id] } },
      include: { review: true },
    }),
    apiJson<
      {
        id: number;
        status: string;
        hourlyPriceSnapshot: number;
        totalPrice: number;
        paymentStatus: string;
        cancelledBy: string | null;
        cancelledAt: string | null;
        refundPercentage: number | null;
        refundAmount: number | null;
        lessonSummary: string | null;
        review: { id: number; rating: number; comment: string; createdAt: string; updatedAt: string } | null;
      }[]
    >('/api/bookings', { token: adminToken }),
    apiJson<{ totalBookings: number; mockRevenue: number }>('/api/admin/summary', { token: adminToken }),
    apiJson<{ averageRating: number | null; reviewCount: number }>(`/api/tutors/${tutor.id}/reviews`),
  ]);

  assert.equal(dbBookings.length, 3);
  assert.equal(adminBookingsRes.status, 200);
  assert.equal(adminSummaryRes.status, 200);
  assert.equal(tutorReviewsRes.status, 200);
  assert.equal(tutorReviewsRes.body.averageRating, 5);
  assert.equal(tutorReviewsRes.body.reviewCount, 1);

  const byId = new Map(adminBookingsRes.body.map((b) => [b.id, b]));
  const dto1 = byId.get(b1Res.body.id);
  const dto2 = byId.get(b2Res.body.id);
  const dto3 = byId.get(b3Res.body.id);

  assert.ok(dto1 && dto2 && dto3);
  assert.equal(dto1.status, 'COMPLETED');
  assert.equal(dto1.hourlyPriceSnapshot, 400);
  assert.equal(dto1.totalPrice, 400);
  assert.equal(dto1.paymentStatus, 'SUCCESS');
  assert.equal(dto1.lessonSummary, 'Covered audit trails. Homework: Ex 1-3.');
  assert.equal(dto1.review?.rating, 5);
  assert.equal(dto1.review?.comment, 'Updated after acing quiz!');
  assert.ok(
    new Date(dto1.review!.updatedAt).getTime() > new Date(dto1.review!.createdAt).getTime(),
  );

  assert.equal(dto2.status, 'CANCELLED');
  assert.equal(dto2.hourlyPriceSnapshot, 400);
  assert.equal(dto2.totalPrice, 760);
  assert.equal(dto2.paymentStatus, 'REFUNDED_PARTIAL');
  assert.equal(dto2.cancelledBy, 'STUDENT');
  assert.ok(dto2.cancelledAt);
  assert.equal(dto2.refundPercentage, 50);
  assert.equal(dto2.refundAmount, 380);

  assert.equal(dto3.status, 'CANCELLED');
  assert.equal(dto3.hourlyPriceSnapshot, 400);
  assert.equal(dto3.totalPrice, 400);
  assert.equal(dto3.paymentStatus, 'REFUNDED_FULL');
  assert.equal(dto3.cancelledBy, 'TUTOR');
  assert.ok(dto3.cancelledAt);
  assert.equal(dto3.refundPercentage, 100);
  assert.equal(dto3.refundAmount, 400);

  // Retained revenue across these 3 audit records: 400 + (760 - 380) + (400 - 400) = 780 THB
  assert.equal(calculateRetainedRevenue([dto1, dto2, dto3]), 780);
  assert.ok(adminSummaryRes.body.totalBookings >= 3);
  assert.ok(adminSummaryRes.body.mockRevenue >= 780);
});
