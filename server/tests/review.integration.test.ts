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
process.env.JWT_SECRET ??= 'review-integration-test-secret';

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
      email: `rev-${role.toLowerCase()}-${randomUUID()}@test.com`,
      password: await bcrypt.hash(password, 4),
      name: `Test ${role}`,
      role,
      isEmailVerified: true,
      isApproved: role !== 'STUDENT',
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
  const body = (await res.json()) as { token: string };
  assert.equal(res.status, 200);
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

test('F-17 HTTP API: submit, duplicate 409, status 400, validation 400, edit 200, and RBAC 403 (STS-17.1..STS-17.5)', async () => {
  const { user: student, password: studentPwd } = await seedUser('STUDENT');
  const { user: otherStudent, password: otherPwd } = await seedUser('STUDENT');
  const { user: tutor, password: tutorPwd } = await seedUser('TUTOR');

  const profile = await prisma.tutorProfile.create({ data: { userId: tutor.id } });
  tutorProfileIds.push(profile.id);
  const subject = await prisma.subject.create({ data: { name: `Review Subj ${randomUUID()}` } });
  subjectIds.push(subject.id);

  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);

  const completedBooking = await prisma.booking.create({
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
      lessonSummary: 'Completed trees.',
    },
  });
  const confirmedBooking = await prisma.booking.create({
    data: {
      studentId: student.id,
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: new Date(start.getTime() + 2 * 60 * 60 * 1000),
      endTime: new Date(end.getTime() + 2 * 60 * 60 * 1000),
      durationHours: 1,
      hourlyPriceSnapshot: 400,
      totalPrice: 400,
      status: 'CONFIRMED',
    },
  });
  const cancelledBooking = await prisma.booking.create({
    data: {
      studentId: student.id,
      tutorId: tutor.id,
      subjectId: subject.id,
      startTime: new Date(start.getTime() + 4 * 60 * 60 * 1000),
      endTime: new Date(end.getTime() + 4 * 60 * 60 * 1000),
      durationHours: 1,
      hourlyPriceSnapshot: 400,
      totalPrice: 400,
      status: 'CANCELLED',
    },
  });
  bookingIds.push(completedBooking.id, confirmedBooking.id, cancelledBooking.id);

  const studentToken = await loginAs(student.email, studentPwd);
  const otherToken = await loginAs(otherStudent.email, otherPwd);
  const tutorToken = await loginAs(tutor.email, tutorPwd);

  // STS-17.2: Reject CONFIRMED and CANCELLED bookings (400)
  const confirmedRes = await apiJson('/api/reviews', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({ bookingId: confirmedBooking.id, rating: 5, comment: 'Too early' }),
  });
  assert.equal(confirmedRes.status, 400);

  const cancelledRes = await apiJson('/api/reviews', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({ bookingId: cancelledBooking.id, rating: 5, comment: 'Cancelled' }),
  });
  assert.equal(cancelledRes.status, 400);

  // STS-17.3: Reject invalid ratings and blank comment (400)
  for (const invalid of [
    { bookingId: completedBooking.id, rating: 0, comment: 'Good' },
    { bookingId: completedBooking.id, rating: 6, comment: 'Good' },
    { bookingId: completedBooking.id, rating: 4.5, comment: 'Good' },
    { bookingId: completedBooking.id, rating: 5, comment: '   ' },
  ]) {
    const badRes = await apiJson('/api/reviews', {
      method: 'POST',
      token: studentToken,
      body: JSON.stringify(invalid),
    });
    assert.equal(badRes.status, 400);
  }

  // STS-17.5: Non-owner student and tutor receive 403 on POST /api/reviews
  const otherPostRes = await apiJson('/api/reviews', {
    method: 'POST',
    token: otherToken,
    body: JSON.stringify({ bookingId: completedBooking.id, rating: 5, comment: 'Not mine' }),
  });
  assert.equal(otherPostRes.status, 403);

  const tutorPostRes = await apiJson('/api/reviews', {
    method: 'POST',
    token: tutorToken,
    body: JSON.stringify({ bookingId: completedBooking.id, rating: 5, comment: 'Self review' }),
  });
  assert.equal(tutorPostRes.status, 403);

  // STS-17.1: Submit valid review (201) + reject duplicate (409)
  const createRes = await apiJson<{
    id: number;
    bookingId: number;
    studentId: number;
    rating: number;
    comment: string;
    createdAt: string;
    updatedAt: string;
  }>('/api/reviews', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      bookingId: completedBooking.id,
      rating: 5,
      comment: 'Great explanation!',
    }),
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.body.bookingId, completedBooking.id);
  assert.equal(createRes.body.rating, 5);
  assert.equal(createRes.body.comment, 'Great explanation!');

  const dupRes = await apiJson('/api/reviews', {
    method: 'POST',
    token: studentToken,
    body: JSON.stringify({
      bookingId: completedBooking.id,
      rating: 4,
      comment: 'Second review attempt',
    }),
  });
  assert.equal(dupRes.status, 409);

  // Verify GET /api/bookings/:id includes the review
  const bookingRes = await apiJson<{ review: { id: number; rating: number; comment: string } | null }>(
    `/api/bookings/${completedBooking.id}`,
    { token: studentToken },
  );
  assert.equal(bookingRes.status, 200);
  assert.equal(bookingRes.body.review?.id, createRes.body.id);

  // STS-17.5: Non-owner cannot edit review (403)
  const otherEditRes = await apiJson(`/api/reviews/${createRes.body.id}`, {
    method: 'PUT',
    token: otherToken,
    body: JSON.stringify({ rating: 1, comment: 'Tampered' }),
  });
  assert.equal(otherEditRes.status, 403);

  // STS-17.4: Owner edits review in place (200)
  const editRes = await apiJson<{
    id: number;
    rating: number;
    comment: string;
    createdAt: string;
    updatedAt: string;
  }>(`/api/reviews/${createRes.body.id}`, {
    method: 'PUT',
    token: studentToken,
    body: JSON.stringify({ rating: 4, comment: 'Updated notes after exam.' }),
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.body.rating, 4);
  assert.equal(editRes.body.comment, 'Updated notes after exam.');
  assert.ok(new Date(editRes.body.updatedAt).getTime() >= new Date(editRes.body.createdAt).getTime());
});
