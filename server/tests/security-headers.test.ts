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
    assert.ok(csp, 'Expected Content-Security-Policy header');
    const directives = new Map<string, string[]>(
      csp
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...values] = part.split(/\s+/);
          return [name ?? '', values];
        }),
    );
    assert.ok(directives.get('default-src')?.includes("'self'"), 'Expected CSP default-src self');
    assert.ok(
      directives.get('style-src')?.includes('https://fonts.googleapis.com'),
      'Expected Google Fonts style-src',
    );
    assert.ok(
      directives.get('font-src')?.includes('https://fonts.gstatic.com'),
      'Expected Google Fonts font-src',
    );
    assert.ok(directives.get('object-src')?.includes("'none'"), 'Expected CSP object-src none');
    assert.ok(
      directives.get('frame-ancestors')?.includes("'none'"),
      'Expected CSP frame-ancestors none',
    );
  });
});
