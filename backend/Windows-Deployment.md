# Windows deployment

The `RadioTEDU-Jukebox` Windows service (WinSW, LocalSystem) runs `node dist/server.js` with this `backend/` folder as its working directory. Service, IIS and log locations are in `../docs/jukebox-live-toggle-runbook.md`. The build still produces `dist/server.js`, so the service definition does not need to change.

## Switching a server from the legacy backend (one time)

The backend in this folder replaced the legacy raw-SQL backend on 2026-11-02. A server that last ran the legacy build needs these steps once, in a maintenance window. Do not stop IIS or kill the Node process; stop and start only the service.

1. **Prerequisites.** Node.js 22 or newer. Redis 5 or newer for background jobs (the runbook's Memurai on port 6380 qualifies; Redis 3.0.504 does not).
2. **Back up the database** with `pg_dump --format=custom` and check the archive with `pg_restore --list` before anything else.
3. **Environment.** Keep the existing `backend/.env`, then check these variables against `.env.example`:
   - `JWT_SECRET`, `JWT_REFRESH_SECRET`: at least 32 characters (startup fails otherwise). Changing them signs everyone out.
   - `HEALTHCHECK_TOKEN`, `QR_REWARD_SIGNING_SECRET`, `SPOTIFY_ENCRYPTION_KEY`: at least 32 characters if set.
   - `REDIS_URL`: required.
   - `PUBLIC_BASE_PATH=/jukebox`: required behind IIS; the default is the root.
   - `CORS_ORIGINS`: the public origins.
4. **Install and build** in `backend/`: `npm ci`, then `npm run build`.
5. **Upgrade the database:** `npm run db:upgrade-legacy`. The script is additive and idempotent: it adds the member library tables, `songs.file_hash` and `spotify_oauth_states.admin_user_id`, and never drops anything. Do **not** run `npm run migrate` on this database; `prisma/migrations` start from an empty database.
6. **Restart** from an elevated PowerShell: `Restart-Service -Name 'RadioTEDU-Jukebox'`.
7. **Verify** `/jukebox/health/live` (200), `/jukebox/health/ready` with the health token (200 once Redis is reachable), controller sign-in, kiosk registration and Socket.IO, and Spotify playback on one kiosk.

**Rollback:** check out the previous commit, run `npm ci` and `npm run build` again, and restart the service. The database changes are additive, so the legacy backend runs on the upgraded database unchanged.

## Fresh installation

Create the database, set `.env` from `.env.example`, then run `npm ci`, `npm run build` and `npm run migrate`. Register the service as described in the runbook.
