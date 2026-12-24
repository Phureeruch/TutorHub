# Security Policy & Hardening Summary

This document summarizes the security risks identified during Sprint 4 hardening of **TutorHub**, the mitigations implemented (`#71`–`#76`), verification evidence, and known limitations, aligned with **OWASP** guidelines.

---

## 1. Security Hardening Summary

| Issue | PR | Risk / Finding | OWASP Reference | Mitigation Implemented | Verification |
| --- | --- | --- | --- | --- | --- |
| `#71` | `#78` | Password reset accepted `{ email, newPassword }` directly without proof of ownership | OWASP Forgot Password Cheat Sheet | Replaced with two-step flow (`POST /api/auth/forgot-password` + `POST /api/auth/reset-password`). Generates 256-bit random tokens, stores only SHA-256 hashes in `PasswordResetToken`, enforces TTL (default 15 min) and single-use atomic `updateMany`, rejects legacy payload via `.strict()`, returns generic responses, and strips `?resetToken=` from the client URL. | Unit tests (`password-reset-token.test.ts`), PostgreSQL integration tests (`password-reset.integration.test.ts`), and `CI & Docker Build`. |
| `#72` | `#79` | Unthrottled login and password-reset endpoints allowed brute-force and abuse | OWASP API4:2023 (Unrestricted Resource Consumption) | Added PostgreSQL-backed fixed-window rate limiting (`PostgresRateLimitStore`) on `POST /api/auth/login`, `POST /api/auth/forgot-password`, and `POST /api/auth/reset-password`. Uses SHA-256 hashed email keys, `429` + `Retry-After` / `RateLimit-*` headers, fail-closed `503` on store errors, and `trust proxy` configuration. See `docs/security/rate-limiting.md`. | Unit tests (`rate-limit.test.ts`), PostgreSQL integration tests (`auth-rate-limit.integration.test.ts`), and `CI & Docker Build`. |
| `#73` | `#80` | Potential Broken Object Level Authorization (IDOR) across bookings, reviews, and attachments | OWASP API1:2023 (Broken Object Level Authorization) | Audited all route/service ownership checks (no gaps found). Added dedicated integration test suite confirming `401` when unauthenticated, list isolation, and `403` when accessing/modifying another user's booking, review, or attachment. | `server/tests/access-control.integration.test.ts` and `CI & Docker Build`. |
| `#74` | `#81` | File uploads trusted browser-supplied MIME types without verifying actual content | OWASP File Upload Cheat Sheet | Added magic-byte signature validation (`server/src/utils/file-signature.ts`) for PDF, PNG, JPEG, GIF, WEBP, DOC/PPT (OLE), DOCX/PPTX (ZIP), and `text/plain` (rejects NUL bytes, disguised binary headers, and invalid UTF-8). Enforces extension-to-MIME consistency and adds `X-Content-Type-Options: nosniff` on downloads. | Unit tests (`file-signature.test.ts`), multipart HTTP integration test (`attachment-validation.integration.test.ts`), and `CI & Docker Build`. |
| `#75` | `#82` | Missing standard HTTP security headers and exposed `X-Powered-By` | OWASP HTTP Headers Cheat Sheet | Added `helmet` via `server/src/middleware/security-headers.ts` removing `X-Powered-By` and setting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, `Cross-Origin-Resource-Policy: cross-origin`, and a baseline CSP allowing `self` and Google Fonts (`fonts.googleapis.com` / `fonts.gstatic.com`). | Standalone unit test (`security-headers.test.ts`) and `CI & Docker Build`. |
| `#76` | `#83` | No automated dependency or static-analysis security scanning in CI | OWASP Top 10 A06:2021 (Vulnerable and Outdated Components) | Added `.github/workflows/security-scan.yml` running blocking `npm audit` on runtime dependencies (`client`: `--audit-level=high`, `server`: `--audit-level=critical`) and GitHub CodeQL (`javascript-typescript`) on PRs, pushes, and weekly schedules. Actions are pinned to commit SHAs with `persist-credentials: false`. Patched `cross-spawn` (critical) in `server/`. | `Security Scan` workflow (`npm audit` + CodeQL) and `CI & Docker Build`. |

---

## 2. Known Limitations & Accepted Risks

- **Transitive `prisma@7` advisories (`server/`):** After patching `cross-spawn` (critical) with non-breaking `npm audit fix`, 4 `high` severity advisories remain (`effect` and `mysql2`, transitive via `prisma@7`). Resolving them requires a breaking upgrade to `prisma@8.0.1`. TutorHub uses **PostgreSQL** in runtime (not MySQL). Therefore, CI currently gates `server/` runtime audit at `--audit-level=critical` until a planned `prisma@8` migration is completed.
- **Rate limiting scope:** `POST /api/auth/register` is not yet rate limited, and `POST /api/auth/reset-password` keys by IP only (shared NAT IPs share the bucket). Fixed-window counters also allow up to a 2x burst across window boundaries.
- **Email delivery:** Password reset emails use a pluggable `Mailer` interface (`MAIL_WEBHOOK_URL` or local dev outbox). Production deployments must configure a real webhook/email provider.
- **File content inspection:** Magic-byte validation verifies file headers and extension consistency, but does not perform full antivirus/malware scanning or deep archive parsing (e.g., ZIP/DOCX macro inspection).

---

## 3. Reporting a Vulnerability

Please do not open public issues for security vulnerabilities. Report them privately to the repository maintainers with reproduction steps and affected endpoints so they can be triaged and patched promptly.
