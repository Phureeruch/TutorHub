import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { securityHeadersMiddleware } from '../src/middleware/security-headers.js';

const app = express();
app.use(securityHeadersMiddleware());
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

let server: ReturnType<typeof app.listen>;
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('security headers (Helmet)', () => {
  it('sets expected security headers and removes X-Powered-By on /api/health', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);

    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.ok(
      res.headers.get('strict-transport-security')?.includes('max-age='),
      'Expected Strict-Transport-Security header with max-age',
    );
    const csp = res.headers.get('content-security-policy');
    assert.ok(csp?.includes("default-src 'self'"), 'Expected CSP default-src self');
    assert.ok(csp?.includes('https://fonts.googleapis.com'), 'Expected Google Fonts style-src');
    assert.ok(csp?.includes('https://fonts.gstatic.com'), 'Expected Google Fonts font-src');
    assert.ok(csp?.includes("object-src 'none'"), 'Expected CSP object-src none');
    assert.ok(csp?.includes("frame-ancestors 'none'"), 'Expected CSP frame-ancestors none');
  });
});
