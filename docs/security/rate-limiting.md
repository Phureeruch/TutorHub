# Authentication & Password-Reset Rate Limiting

Reference: [OWASP API Security Top 10 (2023) — API4:2023 Unrestricted Resource Consumption](https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/)

## 1. Protected Endpoints & Default Limits

All limits use a fixed time window and are configurable via environment variables without code changes.

| Endpoint | Bucket Scope | Default Max | Default Window | Environment Variables |
| --- | --- | --- | --- | --- |
| `POST /api/auth/login` | Per client IP | `10` requests | `15` minutes (`900000` ms) | `AUTH_LOGIN_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_WINDOW_MS` |
| `POST /api/auth/login` | Per client IP + normalized email | `5` requests | `15` minutes (`900000` ms) | `AUTH_LOGIN_ACCOUNT_RATE_LIMIT_MAX`, `AUTH_LOGIN_RATE_LIMIT_WINDOW_MS` |
| `POST /api/auth/forgot-password` | Per client IP | `5` requests | `15` minutes (`900000` ms) | `AUTH_FORGOT_PASSWORD_RATE_LIMIT_MAX`, `AUTH_FORGOT_PASSWORD_RATE_LIMIT_WINDOW_MS` |
| `POST /api/auth/forgot-password` | Per normalized email | `3` requests | `15` minutes (`900000` ms) | `AUTH_FORGOT_PASSWORD_EMAIL_RATE_LIMIT_MAX`, `AUTH_FORGOT_PASSWORD_RATE_LIMIT_WINDOW_MS` |
| `POST /api/auth/reset-password` | Per client IP | `5` requests | `15` minutes (`900000` ms) | `AUTH_RESET_PASSWORD_RATE_LIMIT_MAX`, `AUTH_RESET_PASSWORD_RATE_LIMIT_WINDOW_MS` |

### Response Behavior
- Allowed requests include `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` (seconds until window reset) for the most restrictive active bucket.
- Over-limit requests short-circuit before password hashing, token lookup, or email dispatch and return `HTTP 429`:
  ```json
  {
    "message": "Too many requests. Please try again later."
  }
  ```
  along with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining: 0`, and `RateLimit-Reset`.

## 2. Keying Strategy

1. **Client IP Resolution (`TRUST_PROXY_HOPS`):**
   - Express `trust proxy` is set via `resolveTrustProxySetting()` (`TRUST_PROXY_HOPS`).
   - Defaults to `1` hop when `NODE_ENV=production` (matching Google Cloud Run's Google Frontend load balancer and Docker Compose's single Nginx proxy) and `false` (`0` hops) in direct local/test runs unless `TRUST_PROXY_HOPS` is explicitly set.
   - Using an exact hop count (`1`) rather than `trust proxy: true` prevents clients from spoofing leftmost `X-Forwarded-For` entries to bypass IP rate limits.
2. **Dual Keying on Login (`IP` + `IP + email`):**
   - Keying `login` on `(IP + email)` (`5 / 15m`) stops targeted password guessing against a single account while avoiding an account-lockout DoS where a remote attacker locks out a legitimate user signing in from another IP.
   - Pairing it with a broader per-IP cap (`10 / 15m`) stops horizontal credential stuffing across many accounts from one IP while still allowing multiple users behind a shared campus/school NAT IP to sign in.
3. **Enumeration-Safe Hashing on Email Keys:**
   - Whenever an email address participates in a bucket key (`login` and `forgot-password`), it is trimmed, lowercased, capped at `320` characters, and hashed with **SHA-256** (`extractHashedEmailFromBody`).
   - Plaintext email addresses are never stored in `RateLimitBucket`, and `forgot-password` applies the exact same threshold and `429` body whether or not an account exists.

## 3. Store Behavior & Multi-Instance Sharing

TutorHub deploys to **Google Cloud Run** (`deploy/deploy.sh`: `--min-instances 0 --max-instances 3`) connected to a shared **Cloud SQL for PostgreSQL** instance.

- **`PostgresRateLimitStore` (`RATE_LIMIT_STORE=postgres`, default):**
  - **Globally shared across all server / Cloud Run instances** connected to the same PostgreSQL database, and persistent across `--min-instances 0` cold starts.
  - Uses a single atomic SQL upsert (`INSERT INTO "RateLimitBucket" ... ON CONFLICT ("key") DO UPDATE ... RETURNING "count", "expiresAt"`) so concurrent requests across instances cannot race to bypass limits.
  - Opportunistically prunes expired rows to keep table size bounded.
- **`MemoryRateLimitStore` (`RATE_LIMIT_STORE=memory`, optional):**
  - **Process-local only — NOT shared across multiple server instances** and wiped whenever a container restarts or scales to zero.
  - Intended only for isolated unit tests or single-process local development without PostgreSQL. Do not enable `RATE_LIMIT_STORE=memory` in multi-instance deployments.

## 4. Deployment Limitations & Residual Risks

1. **Fixed-Window Boundary Bursts:** Fixed windows allow a burst of up to `2x` the limit across the boundary between an expiring window and a new window. This trade-off keeps storage to one row and one atomic SQL roundtrip per bucket.
2. **Database Load Under Volumetric Floods:** `PostgresRateLimitStore` performs one indexed PostgreSQL write per rate-limited request. While effective against application-level password guessing and token brute force, large volumetric L7 floods can still consume database connections; edge rate limiting (e.g., Google Cloud Armor / CDN WAF) should be placed in front of Cloud Run for volumetric DDoS protection.
3. **Proxy Topology Changes:** If an additional CDN or reverse proxy hop (e.g., Cloudflare in front of Cloud Run) is added, `TRUST_PROXY_HOPS` must be incremented to match the exact number of trusted proxy hops; otherwise all traffic behind the outer proxy would share one IP bucket.
4. **Shared NAT Addresses:** Large shared NAT networks (e.g., school Wi-Fi) share the per-IP ceiling (`10` login attempts per `15` minutes). Operators serving high-density NAT networks can raise `AUTH_LOGIN_RATE_LIMIT_MAX` while keeping `AUTH_LOGIN_ACCOUNT_RATE_LIMIT_MAX=5` strict.
