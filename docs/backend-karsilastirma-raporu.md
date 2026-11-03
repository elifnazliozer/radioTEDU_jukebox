# Eski Backend (`backend/`) ile Yeni Backend (`backend-refactor/`) Karşılaştırma Raporu

**Tarih:** 2026-11-02
**Kapsam:** `backend/` (canlıda çalışan, eski) ile `backend-refactor/` (yeni mimari) kaynak kodu, veritabanı modeli, endpoint'ler ve testler.
**Yöntem:** Kaynak kod taraması, route/tablo envanteri ve iki paketin test paketlerinin bu oturumda çalıştırılması. Canlı sunucu, veritabanı ve Spotify hesabı üzerinde deneme yapılmadı.

---

## 1. Kısa özet

| Konu | Eski `backend/` | Yeni `backend-refactor/` |
|---|---|---|
| Mimari | Route dosyalarında toplanmış iş mantığı (ör. `routes/jukebox.ts` tek dosyada 4.167 satır) | Modüler, katmanlı (router → controller → service → port → infra), composition root ile bağımlılık enjeksiyonu |
| Veri erişimi | `pg` ile ham SQL, `schema.sql` + elle yazılmış SQL migration'lar | Prisma 7 (`@prisma/adapter-pg`), `schema.prisma` ve Prisma migration'ları |
| Express | 4.x, CommonJS | 5.x, ESM (`"type": "module"`), Node ≥ 22 |
| Parola hash'i | bcrypt | Argon2id (eski bcrypt/scrypt hash'leri girişte doğrulanıp Argon2id'ye yükseltiliyor) |
| Doğrulama | Zod, route içinde dağınık | Merkezi `validation.middleware` + modül başına `*.schema.ts` (strict) |
| API dokümantasyonu | Yok (elle yazılmış `docs/` dosyaları) | Zod şemalarından otomatik `docs/openapi.json` (`npm run openapi:generate`) |
| Katman kuralları | Yok | `eslint-plugin-boundaries`: service'ler Prisma/Express import edemez |
| Kaynak kod (test hariç `.ts`) | ~12.980 satır | ~6.370 satır |
| Test dosyası / test sayısı | 43 dosya / 363 test | 8 dosya / 25 test |
| Durum | **Canlıda** (Windows servisi) | Hazır ama **canlıya alınmadı**; DB baseline ve staging doğrulaması bekliyor |

---

## 2. Mimari farklar

### Eski backend
- `src/routes/*.ts` dosyaları hem HTTP katmanını hem iş kuralını hem de SQL'i içeriyor.
- `src/db.ts` hem yerel `pg` hem de Neon serverless havuzunu destekliyor.
- Arka plan işleri (`setInterval`) doğrudan `server.ts` ve servis dosyalarından başlatılıyor: podcast senkronu, radyo "now playing" yoklayıcısı ve geçmiş temizliği.
- `process.env` birçok dosyada doğrudan okunuyor.

### Yeni backend
- **`src/core/`**: ortak hata sınıfları (`AppError`), `asyncHandler`, merkezi hata yakalayıcı, request-id, pino logger, auth middleware, env yapılandırması.
- **Portlar** (`core/ports`): `Clock`, `IdGenerator`, `Storage`, `JobQueue`. Servisler bunlara bağımlı, somut uygulamalar `infra/` içinde.
- **Modüller** (`src/modules/`): `identity`, `users`, `devices`, `jukebox`, `catalog` (+ `moderation`), `podcasts`, `radio`, `integrations/spotify`, `jobs`, `admin`. Her modülde `router / controller / service / schema / dto / ports / infra` ayrımı var.
- **`composition-root.ts`**: tüm bağımlılıkların tek yerden bağlandığı nokta.
- `process.env` yalnızca `core/config/env.ts` içinde okunuyor.
- Kaynakta `$queryRaw`, `$executeRaw`, `exec` veya `execSync` yok; ffprobe `spawn` ile kabuksuz (shell'siz) çalıştırılıyor.
- `_template/` modülü yeni modüller için kopyalanacak şablon olarak duruyor ve mount edilmiyor.

---

## 3. Bağımlılık farkları

| Paket | Eski | Yeni |
|---|---|---|
| express | ^4.18 | ^5.2 |
| helmet | ^7 | ^8 |
| express-rate-limit | ^7 | ^8 |
| ORM | — (`pg`, `@neondatabase/serverless`) | `prisma`, `@prisma/client`, `@prisma/adapter-pg` |
| Parola | bcryptjs | argon2 (+ bcryptjs yalnızca eski hash'leri doğrulamak için) |
| Medya | fluent-ffmpeg | `spawn` ile ffprobe, `file-type`, `music-metadata` |
| Push | firebase-admin | — (kaldırıldı) |
| QR | qrcode | — (oyunlaştırma kapsam dışı) |
| OpenAPI | — | zod-openapi |
| Lint | eslint-plugin-security, no-unsanitized | eslint-plugin-boundaries, prettier |
| Neon desteği | Var | Yok |

---

## 4. Endpoint karşılaştırması

### 4.1 İki tarafta da bulunanlar (parite sağlanmış)
- **Auth:** `register`, `login`, `guest`, `refresh`, `logout`, `me`, `upload-avatar`
- **Jukebox:** `connect`, `disconnect`, `devices`, `songs`, `queue`, `vote`, `queue/:deviceId`, `kiosk/register`, `kiosk/now-playing`, `autoplay/trigger`
- **Spotify / kiosk:** `callback`, `auth`, `status`, `app-config` (GET/PUT), `device-auth/*`, `playback-devices`, `kiosk/spotify-token`, `kiosk/spotify-device-auth/*`, `kiosk/spotify-device`, `kiosk/playback-state/:deviceId`, `lyrics`
- **Admin jukebox:** şarkı listeleme/sınıflandırma/silme, `upload-song`, `scan-folder`, `process-song`, `sync-metadata`, `playlist-preview`, `skip`, cihaz CRUD, `logout-all`, `provision`, `spotify-playback-target`
- **Moderasyon:** şarkı/sanatçı engelleme, `blocked`, `moderation/settings`, `moderation/keywords`, `moderation/test`
- **Radyo:** `status`, `schedule`, `history/:channelId`, radio-profiles CRUD + asset/cihaz atama
- **Podcast:** `podcasts`, `podcast-feeds` (GET/POST/DELETE, `sync`)
- **Diğer:** `users/leaderboard`, `profile/me` (GET/PATCH), `profile/favorites`, `jobs/:jobId`

### 4.2 Yalnızca yeni backend'de olanlar
- `GET /health/live` ve token korumalı `GET /health/ready`
- `POST /api/v1/jukebox/kiosk/heartbeat`. Eskide heartbeat yalnızca Socket.IO üzerinden gidiyor; yenide HTTP ile de gönderilebiliyor ve Spotify oynatma uzlaştırması (biten parçayı kapatıp sıradakini başlatma) bu çağrıda yapılıyor.
- `PATCH /admin/devices/:id/playback-target`: sağlayıcıdan bağımsız oynatma hedefi (eski PUT yolu da korunuyor)
- `/api/v1/admin/...` altında merkezi admin router'ı: auth + ADMIN rolü + 100/dk limit + `audit_logs` kaydı. Eski `/jukebox/admin/...` yolları uyumluluk için alias olarak duruyor.
- `/users/me`, `/users/me/profile`, `/users/me/avatar` gibi REST'e daha uygun yollar. `GET /users/me?include=profile` ile profil tek çağrıda alınabiliyor.

### 4.3 Yalnızca eski backend'de olanlar (yeni backend'de eksik)

| Alan | Eksik endpoint / özellik | Not |
|---|---|---|
| **Oyunlaştırma** | `/api/v1/gamification/*` (12 endpoint: market, etkinlikler, QR ödül, oyun oturumu/skor, dinleme heartbeat'i, admin QR token) | Bilinçli olarak kapsam dışı bırakıldı |
| **Üye kütüphanesi** | `GET /profile/library`, `PUT/DELETE /profile/favorites/:kind/:contentId`, `PUT /profile/progress/:episodeId`, `GET/POST/DELETE /profile/history` | Refactor'dan sonra eskiye eklendi; `user_favorites`, `listening_progress`, `listening_history` tabloları yenide yok |
| **Kiosk son çalınanlar** | `GET /jukebox/kiosk/recent/:deviceId` | Kiosk UI'ı kullanıyorsa yeni backend'de 404 döner |
| **Yasal onay** | Kayıtta `terms_accepted`, `terms_version`, `privacy_version`, yaş onayı ve `legal_acceptance_events` kaydı | Yeni backend bu alanları istemiyor (gönderilirse `strictObject` 400 döner). Mobil `AuthContext.register` bu alanları zaten göndermiyor; yani eski backend'de mobil kayıt reddediliyor olabilir, yenide geçer. Yasal onay kaydı yenide tutulmuyor |
| **Üye şarkı kotası** | `member_song_quota_windows` ile zaman pencereli kota (2026-10-26 migration'ı) | Yenide yalnızca bekleyen şarkı limiti var |
| **Söz servis kesintisi** | `lyrics` yanıtındaki `unavailable` alanı (lrclib erişilemezse "söz yok"tan ayrılıyor) | Yenide bu ayrım yok |
| **Arka plan zamanlayıcıları** | Radyo "now playing" yoklayıcısı (`song_history` yazımı ve 24 saatlik temizlik), periyodik podcast feed senkronu | Yenide geçmiş yalnızca okunuyor ve feed senkronu yalnızca manuel/BullMQ ile tetikleniyor |
| **Push bildirim** | firebase-admin ile topic push | Yenide yok |
| **Yardımcılar** | `/favicon.ico`, Chrome devtools `.well-known` 204 yanıtları, `/jukebox/kiosk/*` → `/api/v1/...` 308 yönlendirmesi, `repair:text` betiği, varsayılan podcast feed tohumlaması | Yenide yok |
| **Parola kuralı** | Min. 8 karakter | Yenide min. 10 karakter: istemci doğrulamasıyla uyumsuz olabilir |

> Not: Eski backend'deki son commit'lerde (10 sonuçlu arama, söz kesinti durumu, üye kotası, yasal onay alanları) yapılan değişiklikler yeni backend'e taşınmadı. Refactor 2026-09-26'da tamamlandı; o tarihten sonra eski backend gelişmeye devam etti.

---

## 5. Veritabanı modeli farkları

**Yeni Prisma şemasında bulunan 27 tablo:** `users`, `refresh_tokens`, `auth_login_attempts`, `devices`, `device_sessions`, `guest_daily_song_limits`, `kiosk_provisioning_codes`, `kiosk_credentials`, `songs`, `queue_items`, `votes`, `radio_schedule`, `song_history`, `podcast_feeds`, `podcast_episodes`, `radio_profiles`, `radio_profile_assets`, `radio_profile_playlist_stats`, `spotify_app_config`, `spotify_auth`, `spotify_oauth_states`, `spotify_device_auth`, `blocked_artists`, `blocked_keywords`, `content_filter_settings`, `user_profile_customization`, `audit_logs`.

**Eskide olup yenide olmayan tablolar:**
- Oyunlaştırma: `user_points`, `points_ledger`, `market_items`, `market_redemptions`, `app_events`, `event_registrations`, `qr_rewards`, `qr_reward_claims`, `arcade_games`, `game_play_sessions`, `game_score_submissions`, `listening_sessions`, `badges`, `user_badges`, `user_monthly_rank_scores`
- Sosyal: `comments`, `comment_reports`
- Yasal/kota: `legal_acceptance_events`, `member_song_quota_windows`
- Üye kütüphanesi: `user_favorites`, `listening_progress`, `listening_history`

**Kritik:** `prisma/migrations/20260924000000_init` boş veritabanından üretilmiş bir bootstrap migration'ı. Mevcut canlı veritabanına **uygulanmamalı**. Geçiş için önce canlı şema ile Prisma modeli karşılaştırılmalı ve bir baseline planı hazırlanmalı.

---

## 6. Güvenlik ve dayanıklılık farkları

Eski backend de 2026-09'daki güvenlik turunda büyük ölçüde sertleştirildi: tek kullanımlık kiosk provisioning, timing-safe credential karşılaştırması, SSRF korumalı feed çekimi, upload imza kontrolü, Redis destekli rate limit, advisory lock ile kuyruk serileştirmesi, admin audit log. Bu yüzden iki taraf arasındaki güvenlik farkı "var/yok" farkından çok **yapısal** bir fark:

| Konu | Eski | Yeni |
|---|---|---|
| Admin yetkisi | Router seviyesinde guard, aynı dosyada | Merkezi `/admin` router'ı: tek guard + limit + audit |
| Hata yanıtları | Elle `sendError`, merkezi son hata yakalayıcı | `AppError` hiyerarşisi + `errorHandler`, tutarlı `{code, message, requestId}` |
| Loglama | pino-http + bazı `console` logları | pino-http; `authorization`, cookie ve kiosk credential alanları redakte ediliyor |
| Upload | `fluent-ffmpeg`, imza + uzantı kontrolü | Kalıcı kayıttan **önce** ffprobe denetimi, `file-type` ile imza kontrolü, `Storage` portu |
| Parola | bcrypt (cost 10) | Argon2id + girişte otomatik hash yükseltme |
| Socket.IO kuyruk görünürlüğü | Admin rolü odaya katılabiliyor | Yalnızca ADMIN rolü yetmiyor; cihaz oturumu veya kiosk credential'ı gerekiyor |
| Health check | Yok | `/health/live`, token korumalı `/health/ready` |
| Docker imajı | Son commit'te (0b06236) sertleştirildi | Çok aşamalı build, ffmpeg runtime'da kurulu |

---

## 7. Test ve doğrulama

Bu oturumda çalıştırılan komutlar:

| Paket | Komut | Sonuç |
|---|---|---|
| `backend/` | `npx vitest run` | **42 dosya geçti, 1 atlandı; 360 test geçti, 3 atlandı** (exit 0) |
| `backend-refactor/` | `npx vitest run` | **8 dosya, 25 test geçti** (exit 0) |

Yeni backend'in test kapsamı eskiye göre çok düşük. Eskideki route bazlı entegrasyon testlerinin (kuyruk sözleşmesi, oy puanlama, misafir limiti, Spotify kiosk, podcast feed vb.) çoğunun yenide karşılığı yok. Build, lint ve typecheck bu oturumda çalıştırılmadı.

---

## 8. Canlıya geçiş öncesi yapılması gerekenler

1. **Kırıcı uyumsuzlukları kapatmak:** yasal onay kaydı (`legal_acceptance_events`) ve istemcilerin bunu göndermesi, parola minimum uzunluğu, `kiosk/recent/:deviceId`, söz `unavailable` alanı.
2. **Eksik özellikleri taşımak:** üye kütüphanesi (favoriler, ilerleme, geçmiş), üye şarkı kotası, radyo "now playing" yoklayıcısı ve geçmiş temizliği, periyodik podcast senkronu, push bildirimleri (hâlâ gerekiyorsa).
3. **Oyunlaştırma kararı:** bilinçli olarak kapsam dışı. Geçişten sonra mobil/controller bu endpoint'leri kullanmaya devam edecekse ya taşınmalı ya da istemcide kapatılmalı.
4. **Veritabanı baseline'ı:** canlı şema ile Prisma şemasını salt-okunur karşılaştırıp `prisma migrate resolve` ile baseline oluşturmak. Init migration canlıya uygulanmamalı.
5. **Test paritesi:** eski route testlerini yeni modüllere taşımak, özellikle kuyruk/oy/kiosk/Spotify sözleşme testlerini.
6. **Altyapı:** Redis 5+ (yerel Windows Redis 3.0.504 BullMQ için yetersiz), staging ortamında sözleşme koşusu ve gerçek Spotify hesabı/cihazı ile oynatma testi.

---

## 9. Güncelleme (2026-11-02): eski backend'deki her şey yeni backend'e taşındı

Bölüm 4.3'teki eksiklerin tamamı `backend-refactor/` içine taşındı. Yeni backend'in mimarisi ve eklediği iyileştirmeler korundu: katman kuralları, Argon2id, merkezi admin guard ve audit, strict şemalar, health check, HTTP heartbeat ve kuyruk görünürlüğü politikası.

| Alan | Durum |
|---|---|
| Oyunlaştırma (`/gamification/*`, 13 endpoint) | Yeni `gamification` modülü. Admin QR token'ı hem `/admin/gamification` hem eski yolda; QR token formatı eskiyle aynı |
| Üye kütüphanesi (`/profile/library`, favoriler, ilerleme, geçmiş) | Yeni `library` modülü. **Tabloları yerel veritabanında yok**, migration uygulanmadan 500 döner |
| Jukebox | `kiosk/recent` eklendi. Üye kotası (6 saatte 5), aylık sıralama puanı, 10 sonuçlu Spotify arama sayfalaması, küfür filtresi, `song_rejected` olayı, `started_at` ile 15 sn bekleme süresi eklendi. Kiosk socket handshake'i düzeltildi |
| Kimlik / kullanıcı | Yasal onay ve `legal_acceptance_events` eklendi. `/auth/me` düz yapıda dönüyor. Liderlik tablosunda tüm dönem ve kategoriler var. Avatar GIF desteği, `last_ip` ve `preferred_language` eklendi. Socket'in görebilmesi için cookie yolu düzeltildi |
| Spotify | Sözlerde kesinti durumu (`LYRICS_UNAVAILABLE`), Premium ve kapsam kontrolleri, pasif çalar işleme, cihaz otomatik seçimi ve arama offset'i eklendi |
| Radyo / podcast | "Şu an çalan" izleyicisi, 24 saatlik temizlik, periyodik podcast senkronu ve varsayılan feed'ler eklendi. Bu işleri tek sunucuda çalıştırmak için Redis lease kullanılıyor |
| Uygulama seviyesi | Kiosk ve controller statik olarak sunuluyor. `PUBLIC_BASE_PATH` altında da yayın, favicon/devtools 204 yanıtları ve `/jukebox/kiosk` 308 yönlendirmesi eklendi. Hata yanıtı `{success:false, error, code, message, requestId}` biçiminde |
| Push bildirimi | Taşınmadı: eski backend'de hiçbir yer çağırmıyordu |
| Veritabanı | Şemaya 22 tablo ve 3 kolon eklendi (`users.last_ip`, `users.preferred_language`, `queue_items.started_at`). Boş veritabanı için migration: `prisma/migrations/20261102000000_legacy_parity_tables` (uygulanmadı) |

**Bilinçli farklar:**
- Admin'in kuyruğa şarkı eklemek ve oy vermek için de cihaz oturumu gerekiyor.
- Kelime filtresi tam kelime eşleştiriyor; örneğin "aq" artık "Aquarius"u engellemiyor.
- Radyo dinleyici sayısı rastgele değil, 0 dönüyor.
- Spotify `return_origin` değeri CORS listesiyle sınırlı.
- Yeni şifreler en az 10 karakter. Mobil uygulama şu an 6 karakterde kontrol ediyor.

**İstemci tarafında açık iş:** Mobil uygulamanın kayıt ekranı yasal onay alanlarını göndermiyor. Bu nedenle kayıt eski backend'de de, yenisinde de 400 alıyor.

**Doğrulama (2026-11-02, `backend-refactor/`):**
- `npm run build`, `npm run lint` ve `npx prisma validate` geçti.
- `npx vitest run`: 31 dosya, 189 test geçti.
- `npm run openapi:generate` geçti.
- 3100 portunda canlı smoke testi yapıldı. Health, kiosk/controller statik sayfaları, şarkı listesi ve Spotify araması, cihazlar, radyo, podcast, liderlik tablosu, sözler, misafir girişi, `/auth/me`, bağlanma, kuyruk, `kiosk/recent` ve oyunlaştırma 200 döndü. Sözler, kayıt hataları ve kuyruk yanıtları eski backend'le birebir aynı çıktı.
- Kütüphane endpoint'leri tablolar eksik olduğu için 500 döndü. Redis olmadığı için arka plan işleri kapalıydı.

---

## 10. Birleştirme (2026-11-02)

Yeni backend artık tek backend.

- **Klasörler:** `backend-refactor/` içeriği `backend/` klasörüne taşındı ve eski raw-SQL backend kaldırıldı. Eski kod git geçmişinde duruyor.
- **Korunan yerel dosyalar:** `backend/uploads/` olduğu gibi kaldı. Eski `.env`, `backend/.env.legacy` olarak saklandı.
- **Canlı servis uyumu:**
  - Build sonunda `dist/server.js` giriş dosyası da üretiliyor. Canlıdaki `RadioTEDU-Jukebox` servisi `node dist/server.js` komutunu değişmeden çalıştırabilir.
  - `PUBLIC_BASE_PATH` varsayılanı eskisi gibi boş. Canlı ortam bu değeri `/jukebox` olarak açıkça veriyor.
  - `.env` içindeki boş `KEY=` satırları artık "tanımsız" sayılıyor.
- **Eski veritabanları:** `prisma/legacy-upgrade/20261102_legacy_db_upgrade.sql` (`npm run db:upgrade-legacy`) ekleme yapan ve tekrar çalıştırılabilen bir yükseltme betiği. Yerel `radiotedu` veritabanına, `C:\Users\apc\Desktop\rtjukebox-backups\radiotedu-before-merge-20261102.dump` yedeği alındıktan sonra uygulandı. Yedek `pg_restore --list` ile doğrulandı. Sonrasında veritabanı ile şema arasında eksik tablo ya da kolon kalmadı.
- **CI / nightly:** `db:migrate` yerine `migrate` kullanılıyor. Backend işi lint, typecheck, test ve build çalıştırıyor. JWT secret'ları 32 karakterin üzerine çıkarıldı ve backend çalıştıran işler Node 22 kullanıyor. Docker build'ine `scripts/` eklendi.
- **Dokümanlar:** `backend/README.md`, yeni `backend/Windows-Deployment.md` (canlıya geçiş adımları), kök `README.md` ve `SECURITY.md` güncellendi. `docs/pre-live-release-checklist.md` geçersiz olarak işaretlendi.
- **Doğrulama:**
  - Lint, build ve 31 dosyada 189 test geçti. Testler ve typecheck `.env` olmadan da (CI koşulu) geçti.
  - Yeni backend 3000 portunda çalıştırıldı. Health, kiosk/controller statik sayfaları, şarkı listesi ve arama, radyo, sözler, misafir girişi, bağlanma, kuyruk, `kiosk/recent`, oyunlaştırma ve `profile/library` 200 döndü.
- **Doğrulanmayanlar:** Playwright e2e paketi (tek kullanımlık bir veritabanı gerektiriyor), Docker imajı ve Redis'li arka plan işleri yerelde çalıştırılmadı. Canlı sunucuya geçiş `backend/Windows-Deployment.md` adımlarıyla ayrıca yapılmalı.
