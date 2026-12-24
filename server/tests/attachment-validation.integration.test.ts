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
process.env.JWT_SECRET ??= 'attachment-validation-integration-test-secret';

const { prisma } = await import('../src/lib/prisma.js');
const { app } = await import('../src/server.js');

let server: ReturnType<typeof app.listen>;
let baseUrl = '';
const userIds: number[] = [];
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

async function seedStudentAndToken() {
  const password = 'Password123!';
  const user = await prisma.user.create({
    data: {
      email: `attach-val-${randomUUID()}@test.com`,
      password: await bcrypt.hash(password, 4),
      name: 'Attachment Validation Student',
      role: 'STUDENT',
      isEmailVerified: true,
    },
  });
  userIds.push(user.id);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = (await loginRes.json()) as { token: string };
  return token;
}

test('POST /api/attachments rejects spoofed multipart PDF upload with 400', async () => {
  const token = await seedStudentAndToken();

  const form = new FormData();
  form.append(
    'file',
    new Blob(['<html><script>alert(1)</script></html>'], { type: 'application/pdf' }),
    'fake.pdf',
  );

  const res = await fetch(`${baseUrl}/api/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });

  assert.equal(res.status, 400);
  const body = (await res.json()) as { message: string };
  assert.match(body.message, /does not match/i);
});

test('POST /api/attachments accepts valid PDF and GET sets X-Content-Type-Options: nosniff', async () => {
  const token = await seedStudentAndToken();

  const form = new FormData();
  form.append(
    'file',
    new Blob(['%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'], { type: 'application/pdf' }),
    'notes.pdf',
  );

  const uploadRes = await fetch(`${baseUrl}/api/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });

  assert.equal(uploadRes.status, 201);
  const created = (await uploadRes.json()) as { id: number; name: string; type: string };
  attachmentIds.push(created.id);

  const downloadRes = await fetch(`${baseUrl}/api/attachments/${created.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(downloadRes.status, 200);
  assert.equal(downloadRes.headers.get('x-content-type-options'), 'nosniff');
});
