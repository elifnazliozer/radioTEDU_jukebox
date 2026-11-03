# Codex için sunucu envanter promptu (salt-okunur)

Aşağıdaki çizgiler arasındaki metni olduğu gibi canlı sunucudaki Codex'e ver. Codex'in ürettiği `rtjukebox-server-inventory-*` klasörünü önce kendin incele (içinde gizli değer olmamalı), sonra raporu ve şema dosyasını bana getir.

---

You are on the production Windows server that runs the RadioTEDU Jukebox backend (Windows service `RadioTEDU-Jukebox`, WinSW config `C:/RadioTEDU/runtime/jukebox-service/RadioTEDU-Jukebox.xml`, IIS site rules in `C:/inetpub/wwwroot/web.config`, logs in `C:/ProgramData/RadioTEDU/jukebox/logs`). Your job is to collect an inventory so we can plan a backend cutover. **This is strictly read-only.**

## Hard rules

1. **Change nothing.** Do not start, stop or restart any service, IIS site, app pool or process. Do not edit, create, move or delete files anywhere except inside the output folder described below. Do not run `git checkout/pull/reset/stash/commit`, `npm install/ci/run build`, migrations, or any SQL that writes. Do not change firewall, IIS, registry, environment variables or scheduled tasks.
2. **Never print or save secret values.** This includes passwords, tokens, API keys, JWT secrets, Spotify client secrets, connection-string passwords, cookie values and private keys. For `.env` files and WinSW `<env>` entries, report only the key name, whether it is set, and the value length. The only values you may show are the whitelisted non-secret keys listed in section 4. Mask credentials in any URL as `***`.
3. **Database access is read-only.** Run every `psql` and `pg_dump` command with the environment variable `PGOPTIONS=-c default_transaction_read_only=on`. Use only `SELECT` statements against catalog or statistics views, and `pg_dump --schema-only`. Never dump table data.
4. **HTTP checks are GET only.** Never send credentials and never log in.
5. If a step fails or needs elevation you don't have, note it in the report and continue. Do not work around it.
6. Write everything to a new folder `C:/RadioTEDU/inventory/rtjukebox-server-inventory-<yyyyMMdd-HHmm>/` (create only this folder). The main output is `report.md` in that folder.

## What to collect (one section per item in `report.md`)

### 1. System
- Windows version, hostname, free disk space per drive.
- Versions of `node -v`, `npm -v`, `git --version`, `psql --version` / `pg_dump --version` (search `C:/PostgreSQL/bin` and `C:/Program Files/PostgreSQL/*/bin`), and `ffprobe -version` (first line only).

### 2. Services and processes
- `Get-Service` status and start type for: `RadioTEDU-Jukebox`, any service whose name matches `postgres`, `Redis` or `Memurai`, and `W3SVC` / `WAS`.
- The process listening on ports 3000, 6379, 6380 and 5432 (`Get-NetTCPConnection -State Listen`): PID and process name only.

### 3. WinSW service definition
- From the WinSW XML: `executable`, `arguments`, `workingdirectory`, `logpath`, `stoptimeout`, `onfailure`.
- For any `<env>` entries: names only.
- From this, record the absolute path of the backend folder the service runs (`workingdirectory`). Below, `<BACKEND>` means that folder and `<REPO>` means its parent git repository.

### 4. Backend `.env` inventory (`<BACKEND>/.env`)
- For every key: name, set/empty, value length.
- Show the actual value only for these non-secret keys: `NODE_ENV`, `PORT`, `PUBLIC_BASE_PATH`, `CORS_ORIGINS`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_ALLOW_LEGACY_TOKENS`, `SPOTIFY_REDIRECT_URI`, `RADIO_PROFILES_ENABLED`, `PODCAST_SYNC_INTERVAL_HOURS`, `UPLOAD_DIRECTORY`, `FFPROBE_PATH`, `DB_SSL`.
- For `DATABASE_URL` and `TARGET_DATABASE_URL`: only scheme, user name, host, port and database name; mask the password.
- For `REDIS_URL`: only scheme, host and port.
- Flag any of `JWT_SECRET`, `JWT_REFRESH_SECRET`, `HEALTHCHECK_TOKEN`, `QR_REWARD_SIGNING_SECRET`, `SPOTIFY_ENCRYPTION_KEY` whose length is below 32.
- List any other `.env*` files in `<BACKEND>`, `<REPO>/jukebox-web-controller` and `<REPO>/kiosk-web`: names and key names only.

### 5. Git state of `<REPO>`
- Current branch, `git rev-parse HEAD`, `git log --oneline -15`, and `git remote -v` with any credentials masked.
- `git status --porcelain=v1` (full list) and `git diff --stat`.
- `git stash list`.
- Untracked files under `<BACKEND>/src` (full paths).
- Whether `HEAD` exists on the remote: `git branch -r --contains HEAD`. Use only the local remote-tracking refs; do not fetch.

### 6. Backend source the service actually runs
This is the most important part: the live site uses endpoints that are not in our repository.
- Is `<BACKEND>` the legacy layout (`src/routes/*.ts`, `src/server.ts`) or the Prisma layout (`src/modules/**`, `prisma/`)? List the top-level folders of `<BACKEND>/src`.
- For each of these strings, list every file and line under `<BACKEND>/src` (exclude `node_modules` and `dist`) where it is defined as a route: `auth/web`, `/web/`, `erp-link`, `erp-exchange`, `economy`, `listening/start`, `profile/identity`, `profile/destinations`, `profile/avatar`, `csrf`, `X-RadioTEDU-CSRF`.
- Compare the compiled entry: modification time of `<BACKEND>/dist/server.js` vs. the newest file in `<BACKEND>/src`.
- Package the backend source for us as `backend-source.zip` in the output folder. Include `<BACKEND>/src`, `package.json`, `package-lock.json`, `tsconfig*.json`, `prisma/` if present, and any `*.sql` migration folders. Exclude `.env*`, `node_modules`, `dist`, `uploads`, `coverage` and log files. Before zipping, search the files to include for hard-coded secrets (patterns like `password=`, `secret`, `postgres://user:pass@`, `sk_`, `-----BEGIN`). If you find any, list the file:line in the report **without the value** and leave that file out of the zip.
- If the WordPress theme or plugin that defines the account UI is on this server (search `C:/inetpub/wwwroot` for `wp-content/themes/radiotedu` and plugins containing `radiotedu`), report its path. Also list any files that mention `accountBase`, `auth/web` or `erp`. Do not copy WordPress `wp-config.php` or any file containing database credentials.

### 7. Database (read-only)
Get the connection details from `DATABASE_URL` in `<BACKEND>/.env` without printing them, and set `PGOPTIONS=-c default_transaction_read_only=on`.
- `SELECT version();`, current database name and `SHOW TimeZone;`.
- All tables in `public` with estimated row counts from `pg_stat_user_tables.n_live_tup`. Don't use `count(*)`.
- Whether these exist (yes/no):
  - tables `_prisma_migrations`, `user_favorites`, `listening_progress`, `listening_history`, `legal_acceptance_events`, `member_song_quota_windows`;
  - columns `songs.file_hash`, `spotify_oauth_states.admin_user_id`, `users.last_ip`, `users.preferred_language`, `queue_items.started_at`.
- Any tables that look related to the web or ERP account features (names matching `web`, `session`, `erp`, `csrf`, `economy`, `identity`, `destination`), with their columns (names and types only).
- `refresh_tokens.token_hash`: report only how many rows start with `$2` (bcrypt) and how many are 64-character hex.
- Schema-only dump: `pg_dump --schema-only --no-owner --no-privileges` into `schema.sql` in the output folder.

### 8. Redis
- For ports 6379 and 6380, using `redis-cli` or `memurai-cli` if present: only `redis_version` and `role` from `INFO server` / `INFO replication`. If authentication is required, note it and skip. Never print the password.

### 9. IIS
- From `C:/inetpub/wwwroot/web.config`: for every URL Rewrite rule, its name, match `url` pattern, conditions (summarised) and action type/url. Don't copy anything that looks like a secret.
- List any `web.config.*.bak` files with dates.

### 10. HTTP checks (GET only, no credentials)
Report the status code and the first 120 characters of the body for:
- `http://localhost:3000/health`, `http://localhost:3000/health/live`, `http://localhost:3000/api/v1/radio/status`, `http://localhost:3000/api/v1/auth/web/session`;
- `https://radiotedu.com/jukebox/health/live`, `https://radiotedu.com/api/v1/auth/web/session`, `https://radiotedu.com/jukebox/api/v1/jukebox/devices`.

For `auth/web/session`, also report the response header names only, not the values.

### 11. Uploads and logs
- `<BACKEND>/uploads` (or `UPLOAD_DIRECTORY`): file count and total size per subfolder.
- Log folder: file names, sizes and last-write times. Don't copy log contents.

## Output
- `report.md`, with sections 1–11. Each section should show the exact command or query used (with secrets replaced by `***`) and its result, plus a short "Notes / failures" list.
- `schema.sql` (schema only).
- `backend-source.zip` (source only, as described).

At the end, print the output folder path and a one-paragraph summary. Don't take any other action.

---
