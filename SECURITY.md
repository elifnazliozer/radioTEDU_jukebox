# Security Review

Last reviewed: 2026-09-23. Evidence paths updated 2026-11-02, when `backend/` became the Prisma backend (formerly `backend-refactor/`).

## Automated Gates

- `.github/workflows/ci.yml` runs lint, tests, builds, and npm audit for the backend (plus a type-check), web controller, kiosk, and mobile packages; it also runs the Playwright critical-flow E2E suite against PostgreSQL and Redis.
- Gitleaks and Semgrep run in CI. `.github/workflows/codeql.yml` adds JavaScript/TypeScript CodeQL analysis, and `.github/dependabot.yml` schedules weekly npm and GitHub Actions dependency updates.
- `.github/workflows/nightly.yml` runs Trivy Dockerfile/image scans, OSV-Scanner, and OWASP ZAP against the built jukebox controller.
- Latest `npm audit --json` results: zero findings in `backend`, `jukebox-web-controller`, `kiosk-web`, and `e2e`; `mobile` has 7 moderate and 7 high findings. npm reports that resolving these requires major upgrades to React Native/Metro and React Navigation. The CI audit gate will fail for mobile until that migration is completed.
- Backend tests are service-level Vitest suites with in-memory fakes (`backend/src/modules/**/*.test.ts`), plus the admin router authorization/audit test and a Socket.IO server test. The legacy Supertest and Testcontainers suites were removed with the legacy backend; the E2E suite is the database-backed check.
- ESLint `eslint-plugin-boundaries` keeps Prisma and Express out of services and infrastructure out of controllers (`backend/eslint.config.mjs`).
- MSW-backed component/integration tests cover the web controller, kiosk Spotify device authorization, and mobile guest authentication. Playwright covers the guest/member jukebox queue and kiosk flow.

## Implemented Mitigations

| Area | Mitigation | Evidence |
|------|------------|----------|
| HTTP headers | Express uses Helmet; uploads and static apps get explicit headers. | `backend/src/app.ts` |
| Request abuse | Global `express-rate-limit`, plus per-route limits (auth, writes, heartbeats, admin). | `backend/src/app.ts`, module routers |
| CORS | Explicit `CORS_ORIGINS` allowlist shared by HTTP and Socket.IO. | `backend/src/app.ts`, `backend/src/modules/jukebox/infra/socket-io-server.ts` |
| Secrets | Startup fails unless `JWT_SECRET`/`JWT_REFRESH_SECRET` are at least 32 characters; `process.env` is read only in one module. | `backend/src/core/config/env.ts` |
| Auth response leakage | Session responses map users through DTOs and never expose `password_hash`. | `backend/src/modules/identity/identity.dto.ts` |
| Password storage | New passwords use Argon2id; bcrypt/scrypt hashes are upgraded on login. Refresh tokens are stored hashed. | `backend/src/modules/identity/identity.service.ts` |
| Admin routes | One guard for auth, ADMIN role, rate limit and audit log, shared by legacy aliases. | `backend/src/modules/admin/admin.router.ts` |
| Jukebox mutations | Queue and vote routes require auth plus an active device session; queue reads need a session or kiosk credential. | `backend/src/modules/jukebox/` |
| Kiosk credentials | One-time provisioning codes and device credentials are stored hashed and compared in constant time. | `backend/src/core/security/kiosk-credential.ts`, `backend/src/modules/devices/` |
| Gamification mutations | QR reward, game score, market, event, and listening routes require auth; QR tokens are HMAC-signed. | `backend/src/modules/gamification/` |
| Podcast feeds | Feed administration is admin-only; fetching is SSRF-restricted (DNS pinning, redirect/size limits, no XML entities). | `backend/src/modules/podcasts/` |
| RSS parsing | Vulnerable `react-native-rss-parser` is removed; backend and mobile use `fast-xml-parser`. | `backend/package.json`, `mobile/package.json` |
| Podcast defaults | Known Radio TEDU RSS feeds are seeded before the periodic sync. | `backend/src/modules/podcasts/default-podcast-feeds.ts` |

## Current Limits

- Manual device QA, release signing, and production deployment smoke tests remain outside this local review.
- QR rewards support code entry and app deep links such as `radiotedu://events/qr/<code>`; native in-app camera scanning is not implemented.
- Docker is unavailable in the local environment, so the Testcontainers PostgreSQL/Redis test and full database-backed Playwright E2E run are configured for CI but were not executed locally.
- Mobile dependency advisories remain open pending a React Native and React Navigation major-version migration; see the current audit gate above.
