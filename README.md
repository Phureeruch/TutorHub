# TutorHub

A full-stack peer tutoring platform built across three sprints for CPE 334, connecting **Students**, **Tutors**, and **Admins** with interval-aligned booking, atomic mock payments, 3-tier cancellations, lesson completion notes, editable student reviews, aggregate tutor ratings, and Light/Dark mode themes.

- **Live Deployment (Google Cloud Run):** https://tutorhub-382215818465.asia-southeast1.run.app
- **Health & Readiness Endpoints:** `GET /api/health` and `GET /api/ready`

---

## Prerequisites

- **Node.js:** `22` LTS (matching `Dockerfile` and GitHub Actions CI) and `npm`
- **PostgreSQL 15:** via Docker (`docker compose up -d db`) or local PostgreSQL instance
- **Python 3.12+** *(optional, for `deploy/smoke_test.py`)*

---

## Environment Variables (`server/.env` & Root `.env`)

Copy `.env.example` (for Docker Compose) or `server/.env.example` (for local Node dev). **Never commit real passwords, JWT secrets, or production credentials to Git.**

| Variable | Example (Local Dev Only) | Purpose |
|---|---|---|
| `PORT` | `3000` | Express server port (Cloud Run injects `PORT` automatically) |
| `NODE_ENV` | `development` | `development` \| `production` \| `test` |
| `DATABASE_URL` | `postgresql://postgres:local_postgres_password_dev_only@localhost:5434/tutorhub?schema=public` | PostgreSQL connection string (integration tests automatically switch DB path to `/tutorhub_test`) |
| `JWT_SECRET` | `local_dev_jwt_secret_change_in_production_32chars!` | Signing secret for JWT bearer tokens (`>= 32` chars; Secret Manager in GCP) |
| `ADMIN_PASSWORD` | `local_admin_password_dev_only` | Initial password for seeded `admin@tutorhub.dev` (required when `NODE_ENV=production`) |
| `SEED_DEMO_DATA` | `true` | `true` seeds tutors, students, availability, bookings & sample review; `false` seeds Admin + subjects only |
| `DEMO_USER_PASSWORD` | `local_demo_password_dev_only` | Password for seeded demo accounts when `SEED_DEMO_DATA=true` |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin(s) for CORS |

---

## Local Setup, Migration & Seed

1. **Start PostgreSQL 15 on port `5434`:**
   ```bash
   docker compose up -d db
   ```

2. **Install dependencies:**
   ```bash
   npm --prefix server ci
   npm --prefix client ci
   ```

3. **Configure environment (`server/.env`):**
   ```bash
   cp server/.env.example server/.env
   ```

4. **Generate Prisma client, run migrations (dev & test DBs), and seed data:**
   ```bash
   npx --prefix server prisma generate
   npm --prefix server run db:migrate
   DATABASE_URL="postgresql://postgres:local_postgres_password_dev_only@localhost:5434/tutorhub_test?schema=public" npx --prefix server prisma migrate deploy
   npm --prefix server run seed
   ```
   *(Seeding is idempotent and non-destructive: rerunning `npm --prefix server run seed` never overwrites existing user passwords or existing reviews, and checks overlap/8h daily capacity constraints.)*

5. **Run locally (API on `:3000`, Vite SPA on `:5173`):**
   ```bash
   npm --prefix server run dev
   npm --prefix client run dev
   ```

---

## Build, Lint & Automated Tests

```bash
# Backend unit tests only (no DB required)
npm --prefix server run test:unit

# Full backend unit + PostgreSQL/HTTP integration suite (--test-concurrency=1)
npm --prefix server test
npm --prefix server run build

# Frontend ESLint, Vitest component/unit suite, and production Vite build
npm --prefix client run lint
npm --prefix client test
npm --prefix client run build

# Offline deployment script & smoke-test unit checks
bash deploy/tests/test_deploy_stub.sh
bash deploy/tests/test_release_stub.sh
python3 -m unittest discover -s deploy/tests -p 'test_smoke.py'
```

---

## Docker & Google Cloud Run Deployment

### Local Unified Container (Multi-Stage `Dockerfile`)
```bash
# Build unified SPA + API image
docker build -t tutorhub:latest .

# Or run full Compose stack (db + migrate + server on :3000)
cp .env.example .env
docker compose up --build
```

### GCP Cloud Run Production Pipeline
1. **One-time infrastructure provisioning (`deploy/deploy.sh`):**
   Provisions Artifact Registry, Cloud SQL (`tutorhub-pg`), Secret Manager secrets (`tutorhub-database-url`, `tutorhub-jwt-secret`, `tutorhub-admin-password`, and optional `tutorhub-demo-password` with `--demo`), `tutorhub-migrate` Cloud Run Job, and the `tutorhub` Cloud Run Service.
   ```bash
   bash ./deploy/deploy.sh --demo
   ```
2. **Automated CI/CD on `main` (`.github/workflows/ci-docker.yml` → `.github/workflows/deploy.yml`):**
   Every PR/push runs `test-and-docker`; pushes to `main` build and push the immutable SHA image, resolve its `@sha256` digest via `deploy/release.sh`, execute `tutorhub-migrate` (`npx prisma migrate deploy && npm run seed`), shift `100%` traffic to the new Cloud Run revision, and run `deploy/smoke_test.py`.
3. **Post-deploy smoke check:**
   ```bash
   python3 deploy/smoke_test.py --base-url https://tutorhub-382215818465.asia-southeast1.run.app
   ```
