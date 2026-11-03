# RadioTEDU backend

The single backend for the jukebox, kiosk, web controller and mobile app. It replaced the legacy raw-SQL backend on 2026-11-02 and keeps its HTTP and Socket.IO contracts (see `../docs/backend-karsilastirma-raporu.md`).

## Folder structure

```text
src/
  core/                 # Shared, domain-independent building blocks
  composition-root.ts   # Adapter and module dependency wiring
  modules/
    <module>/           # Feature modules and their layers
      *.router.ts       # Route mounting and middleware
      *.controller.ts   # HTTP input/output mapping
      *.service.ts      # Framework-independent business rules
      *.schema.ts       # Request validation schemas
      *.dto.ts          # Public response shapes and mapping
      ports/            # Repository and provider interfaces
      infra/            # Database and external-system adapters
  routes/               # Canonical API route composition
  app.ts                # Express application composition
  server.ts             # Process startup and shutdown
prisma/
  schema.prisma         # Prisma schema
  migrations/           # Versioned schema changes
```

## Layer rules

- Dependencies flow from router to controller to service to repository port to infrastructure adapter.
- Services do not import Express or Prisma. They use interfaces defined as ports.
- Controllers do not import infrastructure adapters.
- Infrastructure adapters implement ports; domain and service code do not depend on adapter details.
- System time and identifier generation enter through the shared `Clock` and `IdGenerator` ports. Spotify OAuth/playback HTTP uses a provider port; feed fetching, catalog access, audio probing, storage, and jobs also stay behind ports.
- Keep each file focused on one responsibility and keep admin behavior separate from public behavior.
- Database schema changes use Prisma migrations. Do not use `prisma db push` or raw SQL in application code. The one exception is `prisma/legacy-upgrade/`, an idempotent upgrade script for databases created by the legacy backend.
- The HTTP API has one canonical prefix: `/api/v1`.
- Compatibility aliases remain mounted only when they pass through the same authentication and authorization guards as their canonical routes.

## Commands

| Task | Command |
|---|---|
| Develop | `npm run dev` |
| Lint / test | `npm run lint`, `npm test` |
| Type-check / build | `npm run typecheck`, `npm run build` (needs a valid `DATABASE_URL` string; Prisma generation does not connect) |
| Start | `npm start` (`node dist/server.js`, which loads `dist/src/server.js`) |
| Fresh database | `npm run migrate` |
| Database created by the legacy backend | back it up, then `npm run db:upgrade-legacy` (see `Windows-Deployment.md`) |
| OpenAPI | `npm run openapi:generate` writes `docs/openapi.json` |

The backend also serves the kiosk (`/kiosk`) and the built web controller (`/controller`) from `KIOSK_STATIC_DIRECTORY` and `CONTROLLER_DIST_DIRECTORY`, and `/uploads`, under both `/` and `PUBLIC_BASE_PATH`.

Background work: BullMQ jobs, the radio now-playing watcher and periodic podcast sync need Redis 5 or newer (`REDIS_URL`). Without Redis the HTTP API keeps running and job endpoints answer 503.

Audio processing requires `ffprobe` on `PATH` (or `FFPROBE_PATH`); Docker installs ffmpeg in the runtime image. Files over four hours or 50 MB are rejected.

The `_template/` module is deliberately unmounted reusable scaffolding.
