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
process.env.JWT_SECRET ??= 'access-control-integration-test-secret';

const { prisma } = await import('../src/lib/prisma.js');
const { app } = await import('../src/server.js');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';

const userIds: number[] = [];
const subjectIds: number[] = [];
const tutorProfileIds: number[] = [];
const bookingIds: number[] = [];
const attachmentIds: number[] = [];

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
  if (attachmentIds.length > 0) {
    await prisma.bookingAttachment.deleteMany({ where: { id: { in: attachmentIds } } });
    attachmentIds.length = 0;
  }
  if (bookingIds.length > 0) {
    await prisma.bookingAttachment.deleteMany({ where: { bookingId: { in: bookingIds } } });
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
    await prisma.bookingAttachment.deleteMany({ where: { uploadedById: { in: userIds } } });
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
      email: `acl-${role.toLowerCase()}-${randomUUID()}@test.com`,
      password: await bcrypt.hash(password, 4),
      name: `ACL ${role}`,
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
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

async function apiJson<T>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<{ status: number; body: T }> {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

async function seedBookingScenario(status: 'CONFIRMED' | 'COMPLETED' = 'CONFIRMED') {
  const studentA = await seedUser('STUDENT');
  const studentB = await seedUser('STUDENT');
  const tutorA = await seedUser('TUTOR');
  const tutorB = await seedUser('TUTOR');
  const admin = await seedUser('ADMIN');

  const subject = await prisma.subject.create({
    data: { name: `ACL Subject ${randomUUID()}` },
  });
  subjectIds.push(subject.id);

  const profileA = await prisma.tutorProfile.create({
    data: { userId: tutorA.user.id, bio: 'Tutor A bio' },
  });
  tutorProfileIds.push(profileA.id);

  await prisma.tutorSubject.create({
    data: { tutorProfileId: profileA.id, subjectId: subject.id, hourlyPrice: 500 },
  });

  const startTime =
    status === 'COMPLETED'
      ? new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  const endTime = new Date(startTime.getTime() + 60 * 60 * 1000);

  const booking = await prisma.booking.create({
    data: {
      studentId: studentA.user.id,
      tutorId: tutorA.user.id,
      subjectId: subject.id,
      startTime,
      endTime,
      durationHours: 1,
      hourlyPriceSnapshot: 500,
      totalPrice: 500,
      status,
    },
  });
  bookingIds.push(booking.id);

  const [studentAToken, studentBToken, tutorAToken, tutorBToken, adminToken] =
    await Promise.all([
      loginAs(studentA.user.email, studentA.password),
      loginAs(studentB.user.email, studentB.password),
      loginAs(tutorA.user.email, tutorA.password),
      loginAs(tutorB.user.email, tutorB.password),
      loginAs(admin.user.email, admin.password),
    ]);

  return {
    studentA,
    studentB,
    tutorA,
    tutorB,
    admin,
    subject,
    booking,
    tokens: {
      studentA: studentAToken,
      studentB: studentBToken,
      tutorA: tutorAToken,
      tutorB: tutorBToken,
      admin: adminToken,
    },
  };
}

test('booking endpoints require authentication', async () => {
  const listRes = await fetch(`${baseUrl}/api/bookings`);
  assert.equal(listRes.status, 401);

  const detailRes = await fetch(`${baseUrl}/api/bookings/1`);
  assert.equal(detailRes.status, 401);

  const cancelRes = await fetch(`${baseUrl}/api/bookings/1/cancel`, { method: 'PATCH' });
  assert.equal(cancelRes.status, 401);

  const completeRes = await fetch(`${baseUrl}/api/bookings/1/complete`, { method: 'PATCH' });
  assert.equal(completeRes.status, 401);
});

test('booking access control prevents IDOR across students and tutors', async () => {
  const { booking, tokens } = await seedBookingScenario('CONFIRMED');

  // List endpoint only exposes own bookings.
  const studentAList = await apiJson<{ id: number }[]>('/api/bookings', {
    token: tokens.studentA,
  });
  assert.equal(studentAList.status, 200);
  assert.equal(studentAList.body.some((b) => b.id === booking.id), true);

  const studentBList = await apiJson<{ id: number }[]>('/api/bookings', {
    token: tokens.studentB,
  });
  assert.equal(studentBList.status, 200);
  assert.equal(studentBList.body.some((b) => b.id === booking.id), false);

  const tutorBList = await apiJson<{ id: number }[]>('/api/bookings', {
    token: tokens.tutorB,
  });
  assert.equal(tutorBList.status, 200);
  assert.equal(tutorBList.body.some((b) => b.id === booking.id), false);

  // Detail endpoint allows owners + admin, denies unrelated users with 403.
  assert.equal(
    (await apiJson(`/api/bookings/${booking.id}`, { token: tokens.studentA })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/bookings/${booking.id}`, { token: tokens.tutorA })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/bookings/${booking.id}`, { token: tokens.admin })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/bookings/${booking.id}`, { token: tokens.studentB })).status,
    403,
  );
  assert.equal(
    (await apiJson(`/api/bookings/${booking.id}`, { token: tokens.tutorB })).status,
    403,
  );

  // Cancel endpoint denies unrelated users with 403.
  assert.equal(
    (
      await apiJson(`/api/bookings/${booking.id}/cancel`, {
        method: 'PATCH',
        token: tokens.studentB,
        body: JSON.stringify({ reason: 'Unauthorized cancel' }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiJson(`/api/bookings/${booking.id}/cancel`, {
        method: 'PATCH',
        token: tokens.tutorB,
        body: JSON.stringify({ reason: 'Unauthorized cancel' }),
      })
    ).status,
    403,
  );

  // Complete endpoint denies student and unrelated tutor with 403.
  assert.equal(
    (
      await apiJson(`/api/bookings/${booking.id}/complete`, {
        method: 'PATCH',
        token: tokens.studentA,
        body: JSON.stringify({ lessonSummary: 'Not allowed' }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiJson(`/api/bookings/${booking.id}/complete`, {
        method: 'PATCH',
        token: tokens.tutorB,
        body: JSON.stringify({ lessonSummary: 'Wrong tutor' }),
      })
    ).status,
    403,
  );
});

test('review endpoints enforce authentication and ownership', async () => {
  const unauthCreate = await fetch(`${baseUrl}/api/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: 1, rating: 5, comment: 'Unauth' }),
  });
  assert.equal(unauthCreate.status, 401);

  const unauthUpdate = await fetch(`${baseUrl}/api/reviews/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating: 4, comment: 'Unauth edit' }),
  });
  assert.equal(unauthUpdate.status, 401);

  const { booking, tokens } = await seedBookingScenario('COMPLETED');

  // Other student and tutor cannot create a review for Student A's booking.
  assert.equal(
    (
      await apiJson('/api/reviews', {
        method: 'POST',
        token: tokens.studentB,
        body: JSON.stringify({ bookingId: booking.id, rating: 1, comment: 'Spoofed' }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiJson('/api/reviews', {
        method: 'POST',
        token: tokens.tutorA,
        body: JSON.stringify({ bookingId: booking.id, rating: 5, comment: 'Self review' }),
      })
    ).status,
    403,
  );

  // Owner creates review.
  const created = await apiJson<{ id: number }>('/api/reviews', {
    method: 'POST',
    token: tokens.studentA,
    body: JSON.stringify({ bookingId: booking.id, rating: 5, comment: 'Great lesson' }),
  });
  assert.equal(created.status, 201);

  // Other student and tutor cannot edit Student A's review.
  assert.equal(
    (
      await apiJson(`/api/reviews/${created.body.id}`, {
        method: 'PUT',
        token: tokens.studentB,
        body: JSON.stringify({ rating: 1, comment: 'Hijacked' }),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await apiJson(`/api/reviews/${created.body.id}`, {
        method: 'PUT',
        token: tokens.tutorA,
        body: JSON.stringify({ rating: 5, comment: 'Tutor edit' }),
      })
    ).status,
    403,
  );

  // Owner can edit their own review.
  const updated = await apiJson(`/api/reviews/${created.body.id}`, {
    method: 'PUT',
    token: tokens.studentA,
    body: JSON.stringify({ rating: 4, comment: 'Updated by owner' }),
  });
  assert.equal(updated.status, 200);
});

test('attachment endpoints enforce authentication and ownership', async () => {
  const unauthUpload = await fetch(`${baseUrl}/api/attachments`, { method: 'POST' });
  assert.equal(unauthUpload.status, 401);

  const unauthGet = await fetch(`${baseUrl}/api/attachments/1`);
  assert.equal(unauthGet.status, 401);

  const { booking, studentA, tokens } = await seedBookingScenario('CONFIRMED');

  // Tutors cannot upload student attachments.
  const tutorUpload = await apiJson('/api/attachments', {
    method: 'POST',
    token: tokens.tutorA,
    body: JSON.stringify({ name: 'notes.txt', size: 100, type: 'text/plain' }),
  });
  assert.equal(tutorUpload.status, 403);

  // Unlinked attachment uploaded by Student A.
  const unlinkedUpload = await apiJson<{ id: number }>('/api/attachments', {
    method: 'POST',
    token: tokens.studentA,
    body: JSON.stringify({ name: 'private.txt', size: 120, type: 'text/plain' }),
  });
  assert.equal(unlinkedUpload.status, 201);
  attachmentIds.push(unlinkedUpload.body.id);

  assert.equal(
    (await apiJson(`/api/attachments/${unlinkedUpload.body.id}`, { token: tokens.studentA }))
      .status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${unlinkedUpload.body.id}`, { token: tokens.admin })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${unlinkedUpload.body.id}`, { token: tokens.studentB }))
      .status,
    403,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${unlinkedUpload.body.id}`, { token: tokens.tutorA })).status,
    403,
  );

  // Attachment linked to booking (Student A + Tutor A).
  const linked = await prisma.bookingAttachment.create({
    data: {
      bookingId: booking.id,
      uploadedById: studentA.user.id,
      fileName: 'homework.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 256,
      storageKey: randomUUID(),
    },
  });
  attachmentIds.push(linked.id);

  assert.equal(
    (await apiJson(`/api/attachments/${linked.id}`, { token: tokens.studentA })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${linked.id}`, { token: tokens.tutorA })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${linked.id}`, { token: tokens.admin })).status,
    200,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${linked.id}`, { token: tokens.studentB })).status,
    403,
  );
  assert.equal(
    (await apiJson(`/api/attachments/${linked.id}`, { token: tokens.tutorB })).status,
    403,
  );
});
