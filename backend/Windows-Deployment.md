# Windows deployment

The `RadioTEDU-Jukebox` Windows service (WinSW, LocalSystem) runs `node dist/server.js` with this `backend/` folder as its working directory. Service, IIS and log locations are in `../docs/jukebox-live-toggle-runbook.md`. The build still produces `dist/server.js`, so the service definition does not need to change.

## Switching a server from the legacy backend (one time)

The backend in this folder replaced the legacy raw-SQL backend on 2026-11-02. A server that last ran the legacy build needs these steps once, in a maintenance window. Do not stop IIS or kill the Node process; stop and start only the service.

0. **Before the window, check what answers the account API.** radiotedu.com's account page (`/profilim/`) calls `/api/v1/auth/web/*` (session, login, register, refresh, logout, ERP exchange) and `/api/v1/economy/*`. These routes answer live today, but neither this backend nor the legacy one in git defines them. Find out in IIS (`C:/inetpub/wwwroot/web.config`) which application serves them:
   - If IIS sends them to another service, nothing changes.
   - If they reach the `RadioTEDU-Jukebox` Node process, the server runs code that is not in this repository, and switching would break site sign-in. Stop and bring that code into the repository first.
1. **Prerequisites.** Node.js 22 or newer. Redis 5 or newer for background jobs (the runbook's Memurai on port 6380 qualifies; Redis 3.0.504 does not).
2. **Back up the database** with `pg_dump --format=custom` and check the archive with `pg_restore --list` before anything else.
3. **Environment.** Keep the existing `backend/.env`, then check these variables against `.env.example`:
   - `JWT_SECRET`, `JWT_REFRESH_SECRET`: at least 32 characters (startup fails otherwise). Changing them signs everyone out.
   - `SPOTIFY_ENCRYPTION_KEY`: **required in production** (at least 32 characters; startup fails without it). The legacy backend did not use it, so it is usually missing. Every Spotify token refresh is stored encrypted with it; keep it safe and never change it, or every kiosk must reconnect Spotify.
   - `SPOTIFY_REDIRECT_URI`: must be `https://radiotedu.com/jukebox/api/v1/spotify/callback`. In production a non-https value disables Spotify, including token refresh.
   - `HEALTHCHECK_TOKEN`, `QR_REWARD_SIGNING_SECRET`: at least 32 characters if set.
   - `REDIS_URL`: required.
   - `PUBLIC_BASE_PATH=/jukebox`: required behind IIS; the default is the root. The auth cookies and the Socket.IO path depend on it.
   - `CORS_ORIGINS`: the public origins.
   - `TRUST_PROXY_HOPS`: `1` (the default) for IIS in front. Per-IP limits, such as 3 new guests per hour, depend on it.
4. **Install and build** in `backend/`: `npm ci`, then `npm run build`.
5. **Build the web controller.** Users open it at `https://radiotedu.com/jukebox/` (the kiosk QR codes point there), and IIS serves that page from its own folder, not from the backend. In `jukebox-web-controller/`:
   ```powershell
   $env:VITE_APP_BASE_PATH = '/jukebox/'
   $env:VITE_PUBLIC_BASE_PATH = '/jukebox'
   npm ci
   npm run build
   ```
   Copy the contents of `dist/` into the folder IIS serves for `/jukebox/` (back up the old files first). Check that the built `index.html` loads its assets from `/jukebox/assets/`.
6. **Upgrade the database:** `npm run db:upgrade-legacy`. The script is additive and idempotent: it adds the member library tables, `songs.file_hash`, `spotify_oauth_states.admin_user_id` and `return_origin`, and never drops anything. It also marks stored Spotify access tokens expired so each is refreshed once. Do **not** run `npm run migrate` on this database; `prisma/migrations` start from an empty database.
7. **Compare the schema (read-only).** From `backend/`, with `DATABASE_URL` pointing at the live database:
   ```powershell
   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
   ```
   Differences in index names, foreign-key actions or `NOT NULL` on timestamp columns are expected, and so is `ALTER TABLE "audit_logs" ALTER COLUMN "ip_address" SET DATA TYPE inet` (Prisma always reports its unsupported `inet` type). A `CREATE TABLE` or `ADD COLUMN` in the output means the database is missing something the code reads; stop and fix that first. Never redirect this output into a migration file: its first line is a dotenv log message, not SQL.
8. **Restart** from an elevated PowerShell: `Restart-Service -Name 'RadioTEDU-Jukebox'`.
9. **Verify:**
   - `/jukebox/health/live` (200), and `/jukebox/health/ready` with the health token (200 once Redis is reachable).
   - Controller: join as a guest, add a song, vote. A "session expired" message right after adding a song means the auth cookies do not reach the API (check `PUBLIC_BASE_PATH` and the controller build).
   - Member sign-in through the account page, then back in the jukebox.
   - Kiosk registration, Socket.IO, and Spotify playback on one kiosk for more than an hour (one token refresh).

Everyone is signed out once after the switch: refresh tokens are now stored as HMAC values, so the legacy ones no longer match.

**Rollback:** check out the previous commit, run `npm ci` and `npm run build` again, put back the previous controller files, and restart the service. The schema changes are additive and the legacy backend runs on them, with two exceptions:
- Spotify tokens refreshed by the new backend are stored encrypted, which the legacy backend cannot read; every kiosk must reconnect Spotify.
- Sessions created by the new backend do not work in the legacy one; users sign in again.

## Fresh installation

Create the database, set `.env` from `.env.example`, then run `npm ci`, `npm run build` and `npm run migrate`. Register the service as described in the runbook.
