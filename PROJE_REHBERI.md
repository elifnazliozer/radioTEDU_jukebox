# RadioTEDU Jukebox: Proje Rehberi

Bu doküman projedeki her parçanın ne işe yaradığını, birbirleriyle nasıl konuştuğunu ve nasıl çalıştırılıp yayınlandığını anlatır. Bilgiler 2026-11-04 tarihindeki kod okunarak yazıldı (commit `bceb396`, `backend-refactor/` klasörünün `backend/` içine taşındığı sürüm).

## İçindekiler

1. [Proje ne yapıyor?](#1-proje-ne-yapıyor)
2. [Genel mimari](#2-genel-mimari)
3. [Klasör yapısı](#3-klasör-yapısı)
4. [Backend](#4-backend)
5. [Web kontrol paneli (`jukebox-web-controller`)](#5-web-kontrol-paneli-jukebox-web-controller)
6. [Kiosk ekranı (`kiosk-web`)](#6-kiosk-ekranı-kiosk-web)
7. [Mobil uygulama (`mobile`)](#7-mobil-uygulama-mobile)
8. [Uçtan uca akışlar](#8-uçtan-uca-akışlar)
9. [Testler ve CI](#9-testler-ve-ci)
10. [Dağıtım (canlıya alma)](#10-dağıtım-canlıya-alma)
11. [Doküman dizini](#11-doküman-dizini)
12. [Bilinen sorunlar ve dikkat edilecekler](#12-bilinen-sorunlar-ve-dikkat-edilecekler)
13. [Sözlük](#13-sözlük)

---

## 1. Proje ne yapıyor?

RadioTEDU Jukebox, TED Üniversitesi'nin okul radyosu RadioTEDU için yazılmış bir sistemdir. Üç işi bir arada yapar:

1. **Ortak alan jukebox'ı:** Yemekhane gibi bir alanda bir ekran (kiosk) ve hoparlör bulunur. Öğrenciler ekrandaki QR kodu telefonla okutur, şarkı arar, sıraya şarkı ekler ve sıradaki şarkılara oy verir. En çok oy alan şarkı öne geçer, çok eksi oy alan şarkı atlanır.
2. **Radyo ve podcast:** Mobil uygulama canlı radyo kanallarını ve RadioTEDU podcast'lerini çalar (arka planda, kilit ekranında, Android Auto'da).
3. **Oyunlaştırma:** Kullanıcılar şarkı ekleyerek, oy alarak, radyo dinleyerek, etkinliklere katılarak ve mini oyunlar oynayarak puan toplar. Puanlar liderlik tablosunda görünür ve markette ödüllere harcanabilir.

### Kim neyi kullanır?

| Kullanıcı | Ne kullanır | Ne yapabilir |
|---|---|---|
| **Misafir** (hesapsız öğrenci) | Web kontrol paneli veya mobil uygulama | Sadece bir isim girer. Günde 1 şarkı ekleyebilir, oy verebilir. |
| **Üye** (RadioTEDU hesabı olan öğrenci) | Web kontrol paneli, mobil uygulama | 6 saatte 5 şarkı ekler, günde 1 "süper oy" kullanır, puan toplar, oyun oynar, markette harcama yapar. |
| **Admin** (RadioTEDU ekibi) | Web kontrol panelindeki Admin paneli | Kiosk cihazlarını yönetir, Spotify bağlar, şarkı yükler, küfür filtresini ayarlar, şarkı atlatır. |
| **Kiosk** (yemekhanedeki ekran) | `kiosk-web` sayfası | Kullanıcı değil, cihazdır. Kendi kimlik bilgisiyle bağlanır; müziği çalar, sırayı ve QR kodu gösterir. |

---

## 2. Genel mimari

```mermaid
flowchart LR
    subgraph Istemciler
        M[Mobil uygulama<br/>React Native]
        W[Web kontrol paneli<br/>React + Vite]
        K[Kiosk ekranı<br/>düz JavaScript]
    end

    subgraph Sunucu[Windows sunucu]
        IIS[IIS reverse proxy<br/>radiotedu.com/jukebox]
        B[Backend<br/>Node 22 + Express 5]
        PG[(PostgreSQL)]
        R[(Redis / Memurai)]
    end

    subgraph Dis[Dış servisler]
        SP[Spotify Web API<br/>ve Web Playback SDK]
        LR[LRCLIB<br/>şarkı sözleri]
        RSS[Podcast RSS<br/>anchor.fm]
        ST[Radyo yayını<br/>stream.radiotedu.com]
    end

    M -- HTTP + Socket.IO --> IIS
    W -- HTTP + Socket.IO --> IIS
    K -- HTTP + Socket.IO --> IIS
    IIS --> B
    B --> PG
    B --> R
    B --> SP
    B --> LR
    B --> RSS
    K -- müzik çalma --> SP
    M -- canlı yayın --> ST
    M -- RSS --> RSS
```

Kısaca:

- **Tek bir backend** vardır ve üç istemcinin hepsi ona bağlanır.
- **HTTP** (REST, `/api/v1/...`) veri okumak ve işlem yapmak için kullanılır.
- **Socket.IO** anlık güncellemeler içindir: biri şarkı eklediğinde ya da oy verdiğinde, aynı kiosk'a bağlı herkesin ekranındaki sıra hemen yenilenir.
- **PostgreSQL** kalıcı veriyi tutar (kullanıcılar, şarkılar, sıra, oylar, puanlar).
- **Redis** arka plan işleri (BullMQ) ve zamanlanmış görevlerin tek sunucuda çalışmasını sağlayan kilit (leader lease) için kullanılır.
- **Spotify** iki şekilde kullanılır: şarkı arama (Web API) ve çalma (kiosk tarayıcısında Web Playback SDK ya da Spotify Connect ile başka bir cihazda).
- Backend, **kiosk sayfasını ve derlenmiş web kontrol panelini statik dosya olarak da sunar**. Yani canlıda ayrı bir web sunucusuna gerek yoktur.

---

## 3. Klasör yapısı

```text
rtjukebox-main/
├── backend/                  Node.js API sunucusu (Express 5, Prisma, PostgreSQL, Redis)
├── jukebox-web-controller/   Öğrencilerin ve adminlerin kullandığı web arayüzü (React + Vite)
├── kiosk-web/                Yemekhane ekranında açılan sayfa (derleme yok, düz JS)
├── mobile/                   React Native mobil uygulama (Android telefon + Android Auto, iOS iskeleti)
├── e2e/                      Playwright uçtan uca testi (kiosk + kontrol paneli + backend)
├── scripts/                  Yardımcı betik: wait-for-http.mjs (CI'da backend'in açılmasını bekler)
├── docs/                     Tasarım, plan, güvenlik ve doğrulama dokümanları
├── .github/                  CI iş akışları ve Dependabot ayarları
├── .planning/                GSD planlama durumu (v1.0 kilometre taşı, arşivlenmiş)
├── osv-scanner.toml          Gece güvenlik taramasında geçici olarak yok sayılan açıklar
├── README.md                 İngilizce kısa tanıtım
├── SECURITY.md               Güvenlik önlemleri özeti
├── AGENTS.md                 Yapay zekâ ajanları için repo talimatları
├── BACKEND_CHANGES_PENDING.md  2026-01 tarihli eski backend iş listesi (artık tarihsel)
├── Kiosk App Setup & Build.md  Eski bir yapay zekâ sohbet dökümü (tarihsel)
└── UI-Inceleme-Raporu.pdf    Arayüz inceleme raporu
```

Her uygulama kendi `package.json` dosyasına ve kendi `node_modules` klasörüne sahiptir. Ortak bir kök `package.json` (monorepo aracı) yoktur. Her klasörde `npm ci` ayrı ayrı çalıştırılır.

---

## 4. Backend

### 4.1 Teknoloji

| Konu | Seçim |
|---|---|
| Çalışma ortamı | Node.js 22 veya üstü, ESM (`"type": "module"`) |
| Dil | TypeScript 5.9, `strict` |
| HTTP | Express 5, `helmet`, `cors`, `express-rate-limit` |
| Veritabanı | PostgreSQL, Prisma 7 (`@prisma/adapter-pg` ile `pg` sürücüsü) |
| Arka plan işleri | BullMQ (Redis 5 veya üstü gerekir) |
| Anlık iletişim | Socket.IO 4 |
| Doğrulama | Zod 4 (her modülde `*.schema.ts`) |
| Parola hash'i | Argon2id (eski bcrypt hash'leri girişte doğrulanıp Argon2id'ye yükseltilir) |
| Log | Pino, `pino-http` |
| Dosya işleme | `multer` (yükleme), `file-type` (dosya türü kontrolü), `music-metadata` (etiketler), `ffprobe` (süre) |
| Test | Vitest |
| API dokümanı | `zod-openapi` ile Zod şemalarından üretilen `backend/docs/openapi.json` |

### 4.2 Katmanlı yapı

Backend "hexagonal" (portlar ve adaptörler) mimarisiyle yazılmıştır. Her özellik `src/modules/` altında kendi klasöründedir ve her modül aynı katmanlara ayrılır:

```text
router  →  controller  →  service  →  port (arayüz)  ←  infra (Prisma, Spotify, Redis...)
```

| Dosya | Görevi |
|---|---|
| `*.router.ts` | URL'leri tanımlar, middleware ekler (kimlik doğrulama, rate limit, Zod doğrulaması). |
| `*.controller.ts` | HTTP isteğini okur, servisi çağırır, sonucu HTTP yanıtına çevirir. |
| `*.service.ts` | İş kuralları. Express'i veya Prisma'yı **import edemez**; sadece portları kullanır. |
| `*.schema.ts` | İstek gövdesi ve parametreleri için Zod şemaları. |
| `*.dto.ts` | Veritabanı kaydını API yanıt biçimine çeviren fonksiyonlar. |
| `ports/*.ts` | Servisin ihtiyaç duyduğu arayüzler (ör. `JukeboxRepository`). |
| `infra/*.ts` | Portların gerçek uygulamaları (Prisma repository'leri, Spotify adaptörü, Redis kilidi). |
| `*.module.ts` | Modülün parçalarını birbirine bağlar. |

Bu kurallar `eslint.config.mjs` içinde `eslint-plugin-boundaries` ile zorlanır: bir servis `infra/` klasöründen, `express`'ten veya `@prisma/*` paketlerinden import yaparsa lint hata verir.

Ortak kod `src/core/` altındadır:

| Klasör | İçerik |
|---|---|
| `core/auth/` | JWT doğrulama ve `requireAuth`, `optionalAuth`, `requireRole` middleware'leri |
| `core/config/env.ts` | Tüm ortam değişkenlerinin okunduğu **tek** yer (Zod ile doğrulanır) |
| `core/errors/app-error.ts` | `AppError`, `NotFoundError`, `ForbiddenError` gibi hata sınıfları |
| `core/http/` | `asyncHandler`, merkezi hata yakalayıcı, istek kimliği (request-id) |
| `core/infra/` | Yerel dosya depolama, sistem saati, UUID üretici |
| `core/logging/` | Pino logger |
| `core/ports/` | Ortak portlar: `Clock`, `IdGenerator`, `Storage`, `JobQueue` |
| `core/security/` | Kiosk kimlik bilgisi karşılaştırma, AES-256-GCM şifreleme (`secret-box.ts`) |
| `core/validation/` | Zod doğrulama middleware'i |

`src/modules/_template/` yeni modül yazarken kopyalanacak bir şablondur ve hiçbir yere bağlı değildir.

### 4.3 Başlangıç sırası

1. **`src/server.ts`**: Uygulamanın giriş noktası. Composition root'u oluşturur, HTTP sunucusunu açar, Socket.IO'yu bağlar, arka plan görevlerini başlatır. `SIGINT`/`SIGTERM` gelince sırayla kapatır.
2. **`src/composition-root.ts`**: Bütün bağımlılıkların tek yerden bağlandığı yer. Prisma istemcisini, Redis kilidini, her modülü, BullMQ kuyruğunu ve admin router'larını oluşturup birbirine verir. Hangi arka plan işinin hangi fonksiyonu çalıştırdığı da burada yazılıdır.
3. **`src/app.ts`**: Express uygulaması. Statik dosyaları, güvenlik başlıklarını, CORS'u, genel rate limit'i, sağlık uç noktalarını ve `/api/v1` router'ını bağlar.
4. **`src/routes/index.ts`**: `/api/v1` altındaki ön ekleri modüllere dağıtır.

Derleme sonrası `tsc` çıktıyı `dist/src/server.js` olarak üretir. `scripts/write-dist-entry.mjs` ayrıca `dist/server.js` adında küçük bir giriş dosyası yazar. Böylece Windows servisi eskisi gibi `node dist/server.js` ile çalışabilir.

### 4.4 HTTP yüzeyi

`app.ts` içinde tanımlı, API dışındaki adresler. Bunların hepsi hem kökte (`/kiosk`) hem de `PUBLIC_BASE_PATH` altında (`/jukebox/kiosk`) çalışır:

| Adres | Ne sunar |
|---|---|
| `/kiosk` | `kiosk-web` klasörü (önbelleğe alınmaz) |
| `/controller` | `jukebox-web-controller/dist` (SPA; bilinmeyen alt yollar `index.html` döner) |
| `/uploads` | Yüklenen şarkı ve avatar dosyaları (sıkı güvenlik başlıklarıyla) |
| `/health`, `/health/live` | Her zaman `200 {status: "ok"}` |
| `/health/ready` | `Authorization: Bearer <HEALTHCHECK_TOKEN>` ister. Veritabanını ve iş kuyruğunu kontrol eder. Token yanlışsa 404 döner. |
| `/jukebox/kiosk/*` | Eski kiosk istemcileri için `/api/v1/jukebox/kiosk/*` adresine 308 yönlendirme |

Genel kurallar:
- Tüm API isteklerine IP başına **dakikada 120 istek** sınırı uygulanır.
- JSON gövde sınırı 1 MB'dır.
- CORS yalnızca `CORS_ORIGINS` listesindeki adreslere izin verir.

**API sadece `/api/v1` altına bağlıdır, `PUBLIC_BASE_PATH` altına bağlı değildir.** Canlıda IIS, `radiotedu.com/jukebox/api/...` isteklerinden `/jukebox` önekini silerek backend'e iletir. Socket.IO için ise önek korunur (`/jukebox/socket.io`). Ayrıntı için [10.1](#101-canlı-ortam-windows--iis) bölümüne bakın.

### 4.5 Kimlik doğrulama

Sistemde üç tür kimlik vardır.

**1. Kullanıcı (JWT)**
- `POST /auth/login`, `/auth/register` veya `/auth/guest` bir **access token** (24 saat) döner. Misafir olmayanlar ayrıca bir **refresh token** (30 gün) alır.
- Token iki yoldan gönderilebilir:
  - `Authorization: Bearer <token>` başlığı. Mobil uygulama bunu kullanır; token'ları AsyncStorage'da tutar.
  - Çerez. İstek `x-auth-transport: cookie` başlığıyla gelirse token'lar httpOnly çerezlere yazılır: `rtj_access` ve `rtj_refresh`. Web kontrol paneli bunu kullanır ve token'ı JavaScript'te hiç tutmaz.
- Token'lar HS256 ile imzalanır. `iss` (`radiotedu-api`) ve `aud` (`radiotedu-client`) alanları kontrol edilir. `JWT_ALLOW_LEGACY_TOKENS=true` olursa bu alanları olmayan eski token'lar da kabul edilir.
- Roller: `user` (üye), `guest` (misafir), `admin`.
- Refresh token veritabanında HMAC-SHA256 hash'i olarak saklanır. Her yenilemede token değişir (rotation). Kullanılmış eski bir token tekrar gelirse kullanıcının bütün refresh token'ları silinir.
- Aynı kullanıcı adıyla 5 hatalı girişten sonra hesap 15 dakika kilitlenir.

**2. Kiosk cihazı (kiosk credential)**
- Admin bir cihaz oluşturur ve "Provision" ile **tek kullanımlık, 15 dakika geçerli** bir kurulum kodu üretir.
- Kiosk bu kodla `POST /jukebox/kiosk/register` çağırır ve karşılığında 24 saat geçerli bir **kiosk credential** alır. Kiosk 12 saatte bir yeniden kayıt olarak bu süreyi uzatır.
- Credential veritabanında SHA-256 hash'i olarak saklanır (`kiosk_credentials` tablosu).
- Kiosk bu bilgiyi şu yollarla gönderir:
  - `x-kiosk-credential` başlığı (GET isteklerinde)
  - gövdede `device_pwd` alanı (POST isteklerinde)
  - Socket.IO bağlantısında `auth: { deviceId, devicePassword }`

**3. Cihaz oturumu (device session)**
- Bir kullanıcının bir kiosk'a "bağlanması" `POST /jukebox/connect` ile olur ve `device_sessions` tablosuna kayıt düşer.
- Şarkı eklemek, oy vermek ve sırayı okumak için bu oturum gerekir. Oturum yoksa `403 SESSION_REQUIRED` döner.
- **Adminler de sırayı okumak için oturum açmak zorundadır** (`canReadQueue` bilinçli olarak `isAdmin: false` gönderir).

### 4.6 Modüller

Aşağıda her modülün amacı, uç noktaları ve önemli iş kuralları var. Tüm yollar `/api/v1` ile başlar.

**Admin uç noktalarının hepsi iki adreste çalışır:** yeni adres `/api/v1/admin/<alan>/...` ve eski adres (ör. `/api/v1/jukebox/admin/...`). Eski istemciler bozulmasın diye ikisi de açık tutulur. İkisi de aynı korumadan geçer:
- Admin rolü zorunludur.
- Dakikada 100 istek sınırı vardır.
- Her istek `audit_logs` tablosuna kaydedilir: kim, ne yaptı, hangi kayıt, hangi IP.

#### `admin`
Kendi uç noktası yoktur. Diğer modüllerin admin router'larını saran koruma katmanıdır: kimlik doğrulama, admin rolü, rate limit ve denetim kaydı.

#### `identity`: Kayıt, giriş, oturum

| Yöntem | Yol | Açıklama |
|---|---|---|
| POST | `/auth/register` | Üye kaydı |
| POST | `/auth/login` | E-posta ve parola ile giriş |
| POST | `/auth/guest` | Misafir oluşturur; gövde `{display_name}`. Sadece access token döner. |
| POST | `/auth/refresh` | Token yeniler (gövdeden veya `rtj_refresh` çerezinden) |
| POST | `/auth/logout` | Refresh token'ı siler, çerezleri temizler |
| GET | `/auth/me` | Giriş yapmış kullanıcı ve bu ayki puanı |

Kurallar:
- **Rate limit:** IP başına dakikada 5 giriş/kayıt, saatte 3 misafir oluşturma.
- **E-posta:** Sadece bilinen sağlayıcılar (gmail, outlook, hotmail, icloud, yahoo, yandex, proton...), `tedu.edu.tr`, `radiotedu.com` ve `.edu.tr` ile biten adresler kabul edilir.
- **Parola:** En az 10 karakter.
- **Yasal onay:** Kullanım koşulları ve gizlilik onayı zorunludur ve sürüm çiftleri belli değerlerden biri olmalıdır. TEDU dışı e-postalar için 18 yaş onayı gerekir.
- **Aynı e-posta tekrar kaydolursa** genel bir `REGISTRATION_UNAVAILABLE` hatası döner. Böylece bir e-postanın kayıtlı olup olmadığı dışarıdan anlaşılamaz.

#### `users`: Profil, avatar, liderlik tablosu

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/users/leaderboard?period=total\|monthly&category=...` | İlk 50 kullanıcı. Kategori: `total`, `listening`, `events`, `games`, `social`, `jukebox` |
| GET / PATCH | `/users/me`, `/users/me/profile`, `/users/me/favorites` | Profil okuma ve güncelleme (favori şarkı/sanatçı/podcast, başlık, rozet, tema) |
| POST | `/users/me/avatar` | Avatar yükleme (en fazla 2 MB; jpeg, png, gif, webp) |
| GET / PATCH | `/profile/me`, `/profile/favorites` | Eski yollar (mobil uygulama kullanıyor) |
| POST | `/auth/upload-avatar` | Eski avatar yolu |

- Misafirler profil güncelleyemez ve avatar yükleyemez.
- Liderlik tablosuna misafirler ve adminler girmez.

#### `devices`: Kiosk cihazları

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/jukebox/devices` | Aktif cihaz listesi (herkese açık) |
| POST | `/jukebox/kiosk/register` | Kiosk kaydı. Gövde `{device_code, provisioning_code}` ya da `{device_code, credential}` |
| GET / POST | `/admin/jukebox/devices` | Admin: cihazları listele / yeni cihaz oluştur |
| PATCH | `/admin/jukebox/devices/:id` | Admin: ad, konum, aktiflik, yedek Spotify çalma listesi |
| POST | `/admin/jukebox/devices/:id/provision` | Admin: 15 dakikalık tek kullanımlık kurulum kodu üretir |
| POST | `/admin/jukebox/devices/:id/logout-all` | Admin: cihazdaki bütün oturumları ve kiosk credential'ını iptal eder, `force_logout` olayı yayınlar |
| PUT | `/admin/jukebox/devices/:id/spotify-playback-target` | Admin: bu kiosk'un müziği hangi Spotify cihazında çalacağını seçer |

#### `jukebox`: Sıra, oylama, çalma (projenin kalbi)

| Yöntem | Yol | Kim | Açıklama |
|---|---|---|---|
| POST | `/jukebox/connect` | herkes | `{device_code}` ile kiosk'a bağlanır, oturum açar, sırayı döner |
| POST | `/jukebox/disconnect` | giriş yapmış | Oturumu siler |
| GET | `/jukebox/queue/:deviceId` | oturum veya kiosk | Şu an çalan şarkı ve sıra |
| POST | `/jukebox/queue` | oturum | Şarkı ekler: `{device_id, song_id}` ya da `{device_id, spotify_uri}`. Misafirler `x-guest-fingerprint` başlığı da gönderir. |
| POST | `/jukebox/vote` | oturum | `{device_id, queue_item_id, vote: 1 \| -1, is_super}` |
| POST | `/jukebox/kiosk/now-playing` | kiosk | Kiosk "şu şarkıyı çalmaya başladım" ya da "bitti" (`song_id: null`) bildirir |
| POST | `/jukebox/kiosk/heartbeat` | kiosk | Canlılık sinyali; durmuş Spotify çalmasını toparlamayı da tetikler |
| POST | `/jukebox/autoplay/trigger` | kiosk | Sıra boşsa otomatik şarkı ekler (cihaz başına dakikada 1) |
| GET | `/jukebox/kiosk/recent/:deviceId` | oturum veya kiosk | Son çalan 5 şarkı (kiosk bekleme ekranı için) |
| POST | `/admin/jukebox/skip` | admin | Çalan şarkıyı atlatır |

**Puan ve oy kuralları** (`jukebox-scoring.ts`):

| Oy | Şarkı puanı | Şarkıyı ekleyenin sıralama puanı |
|---|---|---|
| Artı oy | +1 | +1 |
| Eksi oy | −1 | −1 |
| Süper oy | +3 | +2 |
| Şarkı eklemek | – | +2 (misafir değilse) |

- Aynı oyu tekrar vermek oyu geri alır; farklı oy vermek eskisinin yerine geçer.
- **Süper oy** sadece üyeler içindir ve İstanbul saatine göre **günde 1 kez** kullanılabilir. Fazlası `SUPER_VOTE_COOLDOWN` hatası verir.
- Bir sıra öğesinin puanı **−5 veya altına** düşerse:
  - Çalıyorsa atlanır (`song_skipped` olayı).
  - Bekliyorsa sıradan çıkarılır (`song_rejected` olayı).

**Şarkı ekleme sınırları:**

| Kim | Sınır | Hata kodu |
|---|---|---|
| Misafir | Tarayıcı/cihaz parmak izi başına İstanbul gününde 1 şarkı | `GUEST_LIMIT_REACHED` |
| Üye | Bütün kiosk'lar toplamında 6 saatlik pencerede 5 şarkı. Pencere ilk eklemeyle başlar. | `MEMBER_SONG_QUOTA_REACHED` (`resets_at` alanıyla) |
| Admin | Sınır yok; içerik filtresi, tekrar ve "yakın zamanda çaldı" kontrolleri de uygulanmaz | – |

Diğer kontroller:
- Sırada zaten bekleyen bir şarkı tekrar eklenemez.
- Bu kiosk'ta son **15 dakika** içinde çalmış bir şarkı eklenemez (`SONG_PLAYED_RECENTLY`).

**Ekleme sırasında yapılan kontroller** (tek bir Serializable veritabanı işleminde, çakışmada 3 kez tekrar denenir):
1. Cihaz aktif mi, kullanıcının oturumu var mı?
2. Spotify şarkısıysa `songs` tablosuna kaydedilir.
3. Gizli veya müzik olmayan (jingle, reklam) yerel kayıtlar eklenemez.
4. Engellenmiş, pasif veya açık içerikli (explicit) şarkılar reddedilir.
5. Engellenmiş sanatçı veya yasaklı kelime kontrolü yapılır.
6. Kota, tekrar ve 15 dakika kuralları uygulanır.

Spotify şarkıları için ayrıca katalog modülündeki tam içerik filtresi (şarkı sözü dahil) çalışır.

**Sıra düzeni:** Önce çalan şarkı gelir. Bekleyenlerde kullanıcı eklemeleri otomatik eklemelerin önündedir; sonra puana göre (yüksek önce), eşitlikte ekleme zamanına göre (eski önce) sıralanır.

**Otomatik çalma (autoplay):** Sıra boşalınca kiosk tetikler.
- Kaynak, cihazın yedek çalma listesidir. O yoksa cihaza atanmış radyo profilinin Spotify listesi kullanılır.
- Listeden en fazla 50 şarkı alınır, açık içerikliler ve filtreye takılanlar elenir.
- **En az çalınanlar** arasından rastgele biri seçilir (`radio_profile_playlist_stats`).
- Liste yoksa rastgele bir yerel şarkı çalınır.
- Otomatik şarkılar "Radio TEDU (Otomatik)" adıyla görünür.

**Jingle ve reklam:** Cihaza bir radyo profili atanmışsa:
- her N şarkıda bir rastgele bir jingle,
- her M dakikada bir profildeki bütün reklamlar

sıranın başına eklenir.

**Spotify toparlama:** Kiosk'un her heartbeat'inde (cihaz başına en fazla 20 saniyede bir) Spotify'ın gerçek durumu kontrol edilir. Spotify başka şarkıya geçmiş ya da durmuşsa sıradaki şarkı başlatılır. Bir şarkı başladıktan sonraki 15 saniye bu kontrolden muaftır.

#### `catalog`: Şarkı kataloğu, yükleme ve içerik filtresi

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/jukebox/songs?search=` | Arama yoksa: yerel şarkılar (20'şer). Arama varsa: filtreden geçen Spotify sonuçları ve ardından yerel eşleşmeler. |
| GET | `/admin/jukebox/songs` | Admin: tüm şarkılar ve kaç kez çalındıkları |
| POST | `/admin/jukebox/upload-song` | Admin: ses dosyası yükler (çok parçalı form alanı `song`, en fazla 50 MB, dakikada 10) |
| DELETE | `/admin/jukebox/songs/:id` | Admin: şarkıyı engeller (kaydı silmez) |
| PATCH | `/admin/jukebox/songs/:id/classification` | Admin: görünürlük (`public`/`hidden`) ve tür (`music`/`jingle`/`ad`) |
| POST / DELETE | `/admin/jukebox/songs/:id/block`, `/artists/block` | Admin: şarkı veya sanatçı engelleme |
| GET / PUT | `/admin/jukebox/moderation/settings` | Admin: filtre ayarları |
| GET / POST / DELETE | `/admin/jukebox/moderation/keywords` | Admin: yasaklı kelimeler |
| POST | `/admin/jukebox/moderation/test` | Admin: bir metnin veya şarkının filtreye takılıp takılmadığını dener |
| POST | `/admin/jukebox/scan-folder`, `/process-song`, `/sync-metadata` | Admin: arka plan işi başlatır, `job_id` döner |
| GET | `/admin/jukebox/playlist-preview?url=` | Admin: Spotify çalma listesi önizlemesi |

**İçerik filtresi** (`moderation/content-filter.ts`), iki aşamada çalışır.

Hızlı kontroller (aramada da çalışır):
- Spotify `explicit` işaretli mi?
- Şarkı veya sanatçı engelli mi?
- Başlık ya da sanatçı adında yasaklı bir kelime **tam kelime olarak** geçiyor mu? Örneğin "aq" kelimesi "Aquarius" adlı şarkıyı engellemez.

Şarkı sözü kontrolü (sadece sıraya ekleme ve autoplay sırasında, ayarlardan açıksa):
- Sözler LRCLIB'den çekilir ve küfür kontrolünden geçirilir.
- Söz bulunamazsa ve Spotify popülerliği ayarlanan eşiğin (varsayılan 15) altındaysa şarkı reddedilir. Mantık şu: sözleri kontrol edilemeyen bilinmeyen şarkılara güvenilmez.

**Küfür tespiti** (`moderation/profanity.ts`):
- Metin önce normalleştirilir:
  - Türkçe karakterler sadeleştirilir (ı→i, ç→c...).
  - Leetspeak çözülür (0→o, 4→a, @→a...).
  - Tekrarlanan harfler kısaltılır.
- Ardından adminin eklediği kelimeler ve yaklaşık 40 hazır Türkçe/İngilizce desenle karşılaştırılır.

**Yükleme:**
- Dosya türü uzantıya göre değil, dosyanın içeriğine göre anlaşılır. Kabul edilenler: mp3, wav, flac, ogg, m4a, aac.
- Aynı dosya SHA-256 hash'iyle tanınır ve ikinci kez kaydedilmez.
- `ffprobe` ile ses akışı ve süre (en fazla 4 saat) kontrol edilir.
- Dosya `uploads/songs/<hash>.<uzantı>` olarak saklanır.
- Etiketler (başlık, sanatçı, albüm) arka plan işinde okunur.

#### `integrations/spotify`: Spotify bağlantısı

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET / PUT | `/admin/spotify/app-config` | Admin: Spotify uygulamasının Client ID ve Secret değeri. Secret veritabanında şifreli tutulur. |
| GET | `/admin/spotify/auth`, `/status` | Admin: genel Spotify hesabını bağlama (OAuth + PKCE) |
| POST / GET / DELETE | `/admin/spotify/device-auth/...` | Admin: bir kiosk'a ayrı bir Spotify hesabı bağlama, durumunu görme, bağlantıyı kaldırma |
| GET | `/admin/spotify/playback-devices` | Admin: Spotify Connect cihazlarını listeler |
| GET | `/spotify/callback`, `/spotify/device-auth/callback` | Spotify'ın OAuth dönüş adresleri. Açılır pencereye `postMessage` ile sonucu bildirir. |
| POST | `/jukebox/kiosk/spotify-token` | Kiosk: Web Playback SDK için kısa ömürlü erişim token'ı |
| POST | `/jukebox/kiosk/spotify-device` | Kiosk: "tarayıcımdaki Spotify oynatıcısı hazır" ya da "kapandı" bildirir |
| POST | `/jukebox/kiosk/spotify-device-auth/status`, `/start` | Kiosk: kendi Spotify bağlantısını kontrol eder veya başlatır |
| GET | `/jukebox/kiosk/playback-state/:deviceId` | Spotify'daki gerçek çalma konumu (ilerleme çubuğu için) |
| GET | `/jukebox/lyrics?title&artist&duration` | Şarkı sözleri (LRCLIB). Kimlik doğrulama gerekmez. |

Kurallar:
- Çalma için **Spotify Premium** hesap ve `streaming`, `user-modify-playback-state`, `user-read-playback-state` izinleri gerekir. Eksikse kiosk'ta Türkçe bir uyarı görünür.
- Spotify token'ları ve Client Secret değeri `SPOTIFY_ENCRYPTION_KEY` ile AES-256-GCM kullanılarak şifrelenir.
- Token'lar süresi dolmadan 5 dakika önce yenilenir.
- **Şarkı çalma hedefi:**
  - Kiosk için bir hedef cihaz seçilmişse orası kullanılır.
  - Seçilmemişse sırayla şunlar denenir: kiosk adını taşıyan oynatıcı (`RadioTEDU <cihaz kodu>`), aktif cihaz, adı `WIN-` ile başlayan bir Windows cihazı, ilk cihaz.
- **LRCLIB** sonuçları bellekte önbelleğe alınır:
  - Bulunan sözler 1 saat tutulur.
  - "Söz yok" sonucu 5 dakika tutulur.

#### `radio`: Radyo durumu, geçmiş ve radyo profilleri

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/radio/status` | Sabit yanıt: yayın adresi (`RADIO_STREAM_URL`) ve "Non-stop Müzik" |
| GET | `/radio/schedule` | Haftalık yayın programı |
| GET | `/radio/history/:channelId` | Kanalda son 15 dakikada çalan şarkılar |
| CRUD | `/admin/radio-profiles` | Admin: radyo profilleri (otomatik çalma listesi, jingle sıklığı, reklam aralığı) |
| POST / DELETE | `/admin/radio-profiles/:id/assets` | Admin: profile jingle veya reklam dosyası bağlama |
| PUT | `/admin/radio-profiles/devices/:deviceId/profile`, `/override` | Admin: cihaza profil atama veya cihaza özel ayar |

**Çalan şarkı takibi:**
- `RADIO_HISTORY_SOURCES` değişkenindeki her kanalın meta veri adresi 30 saniyede bir okunur. ICY metni, Icecast JSON ve genel JSON biçimleri desteklenir.
- Yeni bir şarkıysa `song_history` tablosuna yazılır.
- 24 saatten eski kayıtlar saatte bir silinir.

**Leader lease:** Birden fazla backend örneği çalışsa bile zamanlanmış görevleri sadece biri çalıştırsın diye Redis üzerinde bir kilit (`radiotedu:leader:*` anahtarları) kullanılır. Podcast senkronu da aynı kilidi kullanır. Redis yoksa görevler atlanır, API çalışmaya devam eder.

#### `podcasts`: Podcast akışları

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/podcasts?page&per_page` | Aktif akışlardaki bölümler, en yeniden eskiye |
| GET / POST / DELETE | `/admin/podcast-feeds` | Admin: RSS/Atom akışı ekle, listele, sil |
| POST | `/admin/podcast-feeds/sync` | Admin: senkronu hemen başlat (arka plan işi) |

- **Senkron:** Açılıştan 30 saniye sonra ilk kez, sonra her `PODCAST_SYNC_INTERVAL_HOURS` saatte (varsayılan 6) çalışır.
- **Varsayılan akışlar:** `DEFAULT_PODCAST_FEEDS` boşsa üç RadioTEDU podcast'i (anchor.fm) kullanılır.
- **SSRF koruması** (`ssrf-safe-feed-fetcher.ts`). Admin bir akış adresi girdiğinde sunucunun iç ağa istek atmasını engeller:
  - Sadece http/https ve 80/443 portları kabul edilir.
  - DNS'in döndürdüğü **her** adres herkese açık bir IP olmalıdır.
  - Bağlantı çözümlenen IP'ye sabitlenir; böylece DNS sonradan değiştirilerek kandırılamaz.
  - En fazla 3 yönlendirme izlenir.
  - Zaman aşımı 10 saniye, boyut sınırı 5 MB'dır.

#### `gamification`: Puan ekonomisi

Bütün uç noktalar giriş ister. Yazma işlemleri (kullan, katıl, oyna) ayrıca **üye hesabı** ister; misafirler 403 alır.

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/gamification/me`, `/home` | Puanlar ve ana sayfa özeti (etkinlik, oyun, market) |
| GET / POST | `/gamification/market`, `/market/:id/redeem` | Market ürünleri ve satın alma (stok ve harcanabilir puan kontrolü tek işlemde) |
| GET / POST | `/gamification/events`, `/events/:id/register`, `/events/my-tickets` | Etkinlikler ve kayıt |
| POST | `/gamification/events/qr/claim` | Etkinlikte okutulan QR koddan puan alma |
| GET / POST | `/gamification/games`, `/games/:id/sessions`, `/games/:id/score` | Oyun listesi, oyun turu başlatma, skor gönderme |
| POST | `/gamification/listening/heartbeat` | Radyo/podcast dinleme süresi bildirimi (dakikada 1) |
| POST | `/admin/gamification/qr-rewards/:id/token` | Admin: imzalı QR ödül kodu üretir |

Puan kuralları:
- **Oyun:** Puan, skor × oyunun puan katsayısı olarak hesaplanır ve oyunun **günlük sınırını** aşamaz. Her tur önce sunucuda başlatılmalıdır (2 saat geçerli). Aynı tur iki kez gönderilemez.
- **Dinleme:** Her heartbeat en fazla 60 saniye sayar. Her 300 saniyede 1 puan verilir.
- **QR ödülü:**
  - Kod `QR_REWARD_SIGNING_SECRET` (yoksa `JWT_SECRET`) ile HMAC imzalıdır ve 15 dakika geçerlidir.
  - Her kullanıcı bir ödülü bir kez alabilir.
- **Kayıt:** Her puan hareketi `points_ledger` tablosuna yazılır. Kategori toplamları (`listening`, `events`, `games`, `social`, `jukebox`) ve aylık sıralama güncellenir.

#### `library`: Kişisel kütüphane

Favoriler (radyo kanalı, podcast, bölüm), podcast dinleme ilerlemesi ve dinleme geçmişi tutulur. Uç noktalar: `GET /profile/library`, `PUT/DELETE /profile/favorites/:kind/:id`, `PUT /profile/progress/:id`, `GET/POST/DELETE /profile/history`. Bu uç noktalar yalnızca `Authorization: Bearer` başlığıyla çalışır; çerezle gelen istek kabul edilmez. Bu tablolar radiotedu.com WordPress sitesinin hesap sayfası için eklenmiştir (bkz. `docs/radiotedu-hesap-endpointleri.md`).

#### `jobs`: Arka plan işleri

- **Durum sorgulama:** `GET /jobs/:jobId` işin durumunu, ilerlemesini ve sonucunu döner. İşi sadece başlatan kullanıcı veya bir admin görebilir.
- **Kuyruk:** BullMQ kuyruğunun adı `radiotedu-background-jobs`.
  - Bir iş en fazla 3 kez denenir.
  - Aynı anda 2 iş çalışır.
  - Biten işler 24 saat, başarısız işler 7 gün saklanır.

| İş adı | Ne yapar |
|---|---|
| `process-song` | Yüklenen dosyanın etiketlerini ve süresini okur |
| `scan-folder` | `uploads/songs` klasörünü tarar, kayıtlı olmayan dosyaları ekler |
| `sync-metadata` | Spotify şarkılarının bilgilerini yeniler |
| `podcast-feed-sync` | Bir veya tüm podcast akışlarını çeker |

Redis yoksa iş uç noktaları `503 JOBS_UNAVAILABLE` döner; API'nin geri kalanı çalışır.

### 4.7 Socket.IO (anlık güncellemeler)

- **Bağlantı yolu:** `${PUBLIC_BASE_PATH}/socket.io` (canlıda `/jukebox/socket.io`).
- **Odalar:** Her kiosk için `device:<cihaz-id>` adında bir oda vardır.

**Kimlik doğrulama:**
- **Kullanıcılar** JWT ile bağlanır (çerez veya `auth.token`). Token'ın süresi dolunca bağlantı kesilir.
- **Kiosk'lar** credential ile bağlanır. Credential 60 saniyede bir yeniden kontrol edilir.

**İstemciden sunucuya giden olaylar:**

| Olay | Kim gönderir | Açıklama |
|---|---|---|
| `join_device` | herkes | Kiosk odasına katılır. Oturum, kiosk credential veya admin rolü gerekir. Dakikada 10. |
| `leave_device` | herkes | Odadan ayrılır |
| `kiosk_heartbeat` | kiosk | 5 saniyede bir canlılık sinyali |
| `playback_progress` | kiosk | Çalma ilerlemesi; odadaki herkese iletilir |

**Sunucudan odaya giden olaylar:**

| Olay | Ne zaman |
|---|---|
| `queue_updated` | Sıra değiştiğinde (şarkı eklendi, oy verildi, şarkı bitti). İçinde tam sıra durumu vardır. |
| `song_skipped` | Çalan şarkı atlandığında |
| `song_rejected` | Bekleyen bir şarkı eksi oylarla sıradan atıldığında |
| `force_logout` | Admin "tüm oturumları kapat" dediğinde |
| `kiosk_heartbeat` | Kiosk'un canlı olduğunu herkese bildirir |
| `playback_progress` | İlerleme çubuğunu senkronlar |

### 4.8 Veritabanı

Şema `backend/prisma/schema.prisma` dosyasındadır. Prisma istemcisi `backend/generated/prisma` klasörüne üretilir (git'e girmez). Tablolar gruplara göre:

| Grup | Tablolar | Açıklama |
|---|---|---|
| Kullanıcı | `users`, `refresh_tokens`, `auth_login_attempts`, `legal_acceptance_events`, `user_profile_customization` | Hesaplar, oturum token'ları, hatalı giriş sayacı, yasal onay kaydı, profil |
| Jukebox | `devices`, `device_sessions`, `kiosk_credentials`, `kiosk_provisioning_codes`, `songs`, `queue_items`, `votes`, `guest_daily_song_limits`, `member_song_quota_windows` | Kiosk'lar, kullanıcı-kiosk bağlantıları, şarkılar, sıra, oylar, kotalar |
| Radyo | `radio_schedule`, `song_history`, `radio_profiles`, `radio_profile_assets`, `radio_profile_playlist_stats` | Yayın programı, çalan şarkı geçmişi, otomatik çalma profilleri |
| Podcast | `podcast_feeds`, `podcast_episodes` | RSS akışları ve bölümleri |
| Spotify | `spotify_app_config`, `spotify_auth`, `spotify_oauth_states`, `spotify_device_auth` | Uygulama ayarı, genel hesap, OAuth geçici durumu, kiosk başına hesap |
| Moderasyon | `blocked_artists`, `blocked_keywords`, `content_filter_settings`, `audit_logs` | Engeller, filtre ayarı, admin denetim kaydı |
| Oyunlaştırma | `user_points`, `points_ledger`, `user_monthly_rank_scores`, `app_events`, `event_registrations`, `qr_rewards`, `qr_reward_claims`, `arcade_games`, `game_play_sessions`, `game_score_submissions`, `listening_sessions`, `market_items`, `market_redemptions`, `badges`, `user_badges` | Puanlar, etkinlikler, oyunlar, market, rozetler |
| Kütüphane | `user_favorites`, `listening_progress`, `listening_history` | Favoriler, ilerleme, geçmiş |
| Sosyal | `comments`, `comment_reports` | Eski veritabanından gelen tablolar; şu an hiçbir modül kullanmıyor |

Önemli alanlar:
- **`songs`:**
  - `source_type`: `local` (yüklenmiş dosya) ya da `spotify`.
  - `visibility`: `public` (aranabilir) ya da `hidden`.
  - `asset_role`: `music`, `jingle` ya da `ad`.
- **`queue_items.status`:** `pending` → `playing` → `played` ya da `skipped`.
- **`queue_items.queue_reason`:** Şarkının neden sırada olduğu: `user`, `admin`, `autoplay`, `jingle`, `ad`.

**Migration'lar** (`prisma/migrations/`):

| Migration | Ne yapar |
|---|---|
| `20260924000000_init` | 27 temel tabloyu oluşturur |
| `20260926000000_song_file_hash` | Aynı dosyanın tekrar yüklenmesini engellemek için `songs.file_hash` |
| `20260926001000_spotify_oauth_admin_binding` | Spotify OAuth durumunu başlatan admine bağlar |
| `20261102000000_legacy_parity_tables` | Eski backend'deki oyunlaştırma, kütüphane ve diğer tabloları ekler (**bkz. [Bilinen sorunlar](#12-bilinen-sorunlar-ve-dikkat-edilecekler)**) |

**Eski veritabanını yükseltme:** `prisma/legacy-upgrade/20261102_legacy_db_upgrade.sql`, eski (ham SQL kullanan) backend'in oluşturduğu bir veritabanını yeni backend'e uygun hale getirir.
- Sadece ekleme yapar (eksik sütun ve tabloları ekler), hiçbir şeyi silmez.
- Birden fazla kez çalıştırılabilir.
- **Canlı veritabanında `npm run migrate` değil, `npm run db:upgrade-legacy` çalıştırılır.**
- Yeni ve boş bir veritabanında ise `npm run migrate` kullanılır.

### 4.9 Ortam değişkenleri

Hepsi `src/core/config/env.ts` içinde doğrulanır. `.env` dosyasında `KEY=` gibi boş bırakılan değer "tanımsız" sayılır. Örnek dosya: `backend/.env.example`.

| Değişken | Zorunlu | Açıklama |
|---|---|---|
| `NODE_ENV` | | `development` / `test` / `production`. Production'da çerezler `secure` olur. |
| `PORT` | | HTTP portu (varsayılan 3000) |
| `DATABASE_URL` | ✔ | PostgreSQL bağlantı adresi |
| `REDIS_URL` | ✔ | Redis adresi (Redis 5 veya üstü) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | ✔ | En az 32 karakter. **Değiştirilirse herkesin oturumu kapanır.** |
| `JWT_ISSUER`, `JWT_AUDIENCE` | | Varsayılan `radiotedu-api` ve `radiotedu-client` |
| `JWT_ALLOW_LEGACY_TOKENS` | | `true` olursa `iss`/`aud` alanı olmayan eski token'lar da kabul edilir |
| `HEALTHCHECK_TOKEN` | | `/health/ready` için token (en az 32 karakter) |
| `PUBLIC_BASE_PATH` | | Canlıda `/jukebox`. Statik dosyalar, çerez yolu ve Socket.IO yolu buna göre ayarlanır. |
| `TRUST_PROXY_HOPS` | | Önde kaç proxy olduğu (varsayılan 1, IIS için). Gerçek istemci IP'si buna göre bulunur. `.env.example` içinde yok. |
| `CORS_ORIGINS` | | Virgülle ayrılmış izinli adresler |
| `UPLOAD_DIRECTORY` | | Yüklenen dosyaların klasörü (varsayılan `./uploads`) |
| `KIOSK_STATIC_DIRECTORY` | | Kiosk dosyaları (varsayılan `../kiosk-web`) |
| `CONTROLLER_DIST_DIRECTORY` | | Derlenmiş kontrol paneli (varsayılan `../jukebox-web-controller/dist`) |
| `FFPROBE_PATH` | | `ffprobe` programının yolu |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | | Spotify uygulama bilgileri. Admin panelinden de girilebilir; veritabanındaki değer önceliklidir. |
| `SPOTIFY_REDIRECT_URI` | | OAuth dönüş adresi (production'da https olmalı) |
| `SPOTIFY_ENCRYPTION_KEY` | production'da ✔ | Spotify sırlarını şifreleme anahtarı (en az 32 karakter). Production'da yoksa backend başlamaz. |
| `QR_REWARD_SIGNING_SECRET` | | QR ödül kodlarının imza anahtarı (yoksa `JWT_SECRET` kullanılır) |
| `RADIO_STREAM_URL` | | `/radio/status` uç noktasının döndüğü yayın adresi |
| `RADIO_HISTORY_SOURCES` | | `[{"channelId":"...","metadataUrl":"..."}]` biçiminde JSON. Boşsa çalan şarkı takibi kapalıdır. |
| `PODCAST_SYNC_INTERVAL_HOURS` | | Podcast senkron aralığı (varsayılan 6) |
| `DEFAULT_PODCAST_FEEDS` | | `[{"title":"...","feedUrl":"..."}]`. Boşsa üç hazır RadioTEDU akışı kullanılır. |
| `POSTGRES_*`, `REDIS_PORT`, `HOST_PORT` | | Sadece `docker-compose.yml` kullanır |

### 4.10 npm komutları (`backend/`)

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme sunucusu, dosya değişince yeniden başlar (`tsx watch`) |
| `npm run build` | Prisma istemcisini üretir, TypeScript'i derler, `dist/server.js` giriş dosyasını yazar |
| `npm start` | Derlenmiş sunucuyu çalıştırır (`node dist/server.js`) |
| `npm run lint` | ESLint (katman kuralları dahil) |
| `npm run typecheck` | Sadece tip kontrolü |
| `npm test` | Vitest testleri |
| `npm run migrate` | Migration'ları **boş/yeni** veritabanına uygular |
| `npm run migrate:dev` | Geliştirmede yeni migration oluşturur |
| `npm run db:upgrade-legacy` | **Eski backend'in** veritabanını yükseltir (canlı sunucu için) |
| `npm run prisma:generate` | Prisma istemcisini üretir |
| `npm run openapi:generate` | `docs/openapi.json` dosyasını yeniden üretir |

### 4.11 Yerelde çalıştırma

```bash
cd backend
cp .env.example .env
```

`.env` içindeki `DATABASE_URL` ve `REDIS_URL` değerlerini düzenleyin. `.env.example` Postgres için `5433` portunu gösterir, ama `docker-compose.yml` Postgres'i `5434` portunda açar. Portu kendi kurulumunuza göre ayarlayın. Sonra:

```bash
docker compose up -d db redis
npm ci
npm run migrate
npm run dev
```

Kontrol paneli için ayrı bir terminalde:

```bash
cd jukebox-web-controller && npm ci && npm run dev
```

Panel `http://localhost:5173`, kiosk `http://localhost:3000/kiosk/?code=<CIHAZKODU>` adresindedir. Vite geliştirme sunucusu `/api` ve `/socket.io` isteklerini otomatik olarak 3000 portuna yönlendirir.

---

## 5. Web kontrol paneli (`jukebox-web-controller`)

### 5.1 Ne işe yarar?

Öğrencilerin telefonlarında açtığı arayüzdür. Kiosk'taki QR kod bu sayfaya `?code=<CIHAZKODU>` ile gelir. Burada şarkı aranır, sıraya eklenir, oy verilir; çalan şarkının sözleri ve liderlik tablosu görünür. Admin rolündeki kullanıcılar aynı sayfada bir **Admin paneli** de açabilir.

Canlıda backend tarafından `/jukebox/controller/` adresinde sunulur.

### 5.2 Teknoloji ve komutlar

- React 19, TypeScript, Vite 7, axios, socket.io-client, lucide-react (ikonlar).
- Test: Vitest + happy-dom + Testing Library + MSW (sahte API).
- Komutlar:
  - `npm run dev`: geliştirme sunucusu
  - `npm run build`: `tsc -b && vite build`, çıktı `dist/`
  - `npm run lint`
  - `npm test`
  - `npm run preview`

### 5.3 Dosyalar

| Dosya | Görevi |
|---|---|
| `src/main.tsx` | Uygulamayı başlatır, CSS dosyalarını yükler |
| `src/App.tsx` | Neredeyse bütün kullanıcı arayüzü (~1850 satır): giriş ekranı, jukebox konsolu, liderlik tablosu, şarkı sözleri, oturum ve Socket.IO yönetimi |
| `src/AdminDashboard.tsx` | Admin paneli (~1740 satır) |
| `src/radioteduAccount.ts` | Üye girişini radiotedu.com hesap sayfasına yönlendirir ve geri dönüşü yakalar |
| `src/runtimeConfig.ts` | API ve Socket.IO adreslerini hesaplar |
| `src/i18n.ts` | Türkçe/İngilizce metinler |
| `src/nowPlayingVotes.ts` | Puan gösterimi, süper oy hakkı (İstanbul günü) |
| `src/jukeboxCatalog.ts` | Arama sonucu → sıraya ekleme isteği dönüşümü |
| `src/guestFingerprint.ts` | Misafir parmak izi (tarayıcıda saklanan rastgele UUID) |
| `src/kioskStatus.ts` | Kiosk çevrimiçi mi? (30 saniyede heartbeat gelmezse çevrimdışı) |
| `src/albumColor.ts` | Albüm kapağından baskın rengi çıkarıp arka planı renklendirir |
| `src/adminSpotifyConfig.ts` | Admin panelindeki Spotify ayarları için yardımcı fonksiyonlar |
| `src/*.css` | `index.css` temel, `studio.css` tema, `studio-login.css` giriş, `studio-admin.css` admin paneli |

### 5.4 Ekranlar

**Giriş ekranı** ("İste. Oyla. Dinle."):
- **Adım 1:** Misafir adı girilir ("Hızlı başla") ya da "Üye girişi" veya "RadioTEDU hesabı oluştur" seçilir.
- **Adım 2:** Cihaz kodu girilir. QR'dan gelindiyse kod hazır gelir.

**Jukebox konsolu:**
- **01 Arama:** Yazarken 350 ms bekleyip arar; dokunulan sonuç sıraya eklenir.
- **02 Şu an çalan:** Kapak, şarkı adı, isteyen kişi, ilerleme çubuğu, oy butonları ve senkron şarkı sözleri (karaoke gibi aktif satır vurgulanır).
- **03 Sıra:** Sıradaki şarkılar; her birinde artı, eksi ve süper oy butonları.
- **Üst çubuk:** Kiosk durumu (çevrimiçi/çevrimdışı), dil, liderlik tablosu, admin butonu, çıkış.

**Liderlik tablosu:** Toplam ve aylık sekmeleri.

**Admin paneli sekmeleri:**

| Sekme | İçerik |
|---|---|
| Spotify çıkışları | Spotify Connect cihazları; her kiosk'un hangi hoparlörde çalacağını seçme |
| Yedek çalma listesi | Sıra boşalınca çalacak Spotify listesi ve otomatik çalma açma/kapama |
| İçerik filtresi | Söz filtresi, popülerlik eşiği, yasaklı kelimeler, test formu |
| Kiosk cihazları | Cihaz oluşturma/düzenleme, kurulum kodu üretme, tüm oturumları kapatma, Spotify uygulama ve hesap bağlantısı |
| Şarkı kütüphanesi | Liste, silme, çoklu dosya yükleme, klasör tarama |

Panelin üstünde ayrıca **Atla** (çalanı geç), **Onar** (bir şarkıyı yeniden işle) ve **Senkronla** (meta verileri yenile) düğmeleri vardır.

### 5.5 Backend ile iletişim

- HTTP istekleri `${API}/api/v1/...` adresine gider:
  - Geliştirmede API adresi `http://<host>:3000` olur.
  - Canlıda sayfanın kendi adresi kullanılır.
  - `VITE_API_ORIGIN` ile değiştirilebilir.
- Socket.IO yolu `${VITE_PUBLIC_BASE_PATH}/socket.io` olur (canlıda `/jukebox/socket.io`).
- **Oturum çerezle tutulur** (`withCredentials` ve `x-auth-transport: cookie`). Token tarayıcı belleğine yazılmaz; sadece kullanıcı bilgisi `localStorage['user']` içinde tutulur.
- Bir istek 401 alırsa önce `/auth/refresh` denenir, olmazsa "oturum süresi doldu" uyarısı çıkar.
- **Üye girişi** uygulamanın içinde yapılmaz:
  - "Üye girişi"ne basılınca önce mevcut bir oturum aranır (`/auth/me`, sonra `/auth/web/session`).
  - Oturum yoksa kullanıcı radiotedu.com'daki hesap sayfasına (`/profilim/?hesap=giris`) yönlendirilir.
  - Geri dönüşte adrese `hesap_donus=1` eklenir ve oturum tekrar kontrol edilir.
- Bağlıyken sıra 3 saniyede bir ayrıca yenilenir. Socket.IO kopsa bile ekran güncel kalsın diye yapılır.

| Değişken | Ne işe yarar |
|---|---|
| `VITE_API_ORIGIN` | API adresini sabitler |
| `VITE_PUBLIC_BASE_PATH` | Socket.IO yolunun öneki (varsayılan `/jukebox/`) |
| `VITE_APP_BASE_PATH` | Derlenen dosyaların yolu (varsayılan `/controller/`) |
| `VITE_ACCOUNT_PAGE_URL` | RadioTEDU hesap sayfası adresi |

---

## 6. Kiosk ekranı (`kiosk-web`)

### 6.1 Ne işe yarar?

Yemekhane gibi ortak alanlardaki ekranda tam ekran açılan sayfadır. İki görevi vardır:
1. **Gösterir:** Şu an çalan şarkı (kapak, ilerleme dalgası, karaoke tarzı şarkı sözleri), katılmak için QR kod, sıradaki şarkılar. Boştayken dönen slaytlar: tanıtım, nasıl kullanılır, ayın liderleri, son çalanlar.
2. **Çalar:** Müziği bu sayfa başlatır.
   - Yerel dosyalar `<audio>` etiketiyle çalınır.
   - Spotify şarkıları tarayıcıdaki **Spotify Web Playback SDK** ile ya da backend üzerinden **Spotify Connect** ile başka bir cihazda (ör. bilgisayardaki Spotify uygulaması) çalınır.

Derleme adımı yoktur. Backend dosyaları olduğu gibi `/jukebox/kiosk/` adresinde sunar.

### 6.2 Dosyalar

| Dosya | Görevi |
|---|---|
| `index.html` | Sayfa iskeleti. CSS ve JS dosyalarını önbelleği atlatan bir ekle (`?v=`) yükler. Socket.IO ve QR kütüphaneleri CDN'den gelir. |
| `config.js` | Cihaz kodunu adresten (`?code=`) veya `localStorage` içinden okur; API, Socket.IO ve QR bağlantı adreslerini hesaplar |
| `app.js` | Ana uygulama (`KioskApp` sınıfı, ~2100 satır): kurulum, kayıt, Socket.IO, çalma akışı, şarkı sözleri, sıra görüntüleme |
| `playback.js` | Bir şarkının nasıl çalınacağına karar verir (`spotify` / `local` / `unsupported`) |
| `spotify-player.js` | Spotify Web Playback SDK sarmalayıcısı; şarkının bittiğini algılar |
| `device-spotify-auth.js` | Kiosk'a Spotify hesabı bağlama ekranı ve açılır pencere akışı |
| `kiosk-extras.js` | Duvar ekranı davranışları (aşağıdaki listeye bakın) |
| `i18n.js` | Türkçe/İngilizce metinler (`?lang=` ile de seçilebilir) |
| `branding.js` | Logo yüklenemezse "RADIO TEDU" yazısı gösterir |
| `style.css`, `studio.css`, `studio-extras.css` | Temel düzen, RadioTEDU tema, ek özellik stilleri |

`kiosk-extras.js` şu davranışları ekler:
- Üstteki kontroller fare veya klavye hareketinden sonra 4 saniye görünür, sonra gizlenir.
- Bağlantı 6 saniye koparsa tam ekran "çevrimdışı" uyarısı çıkar.
- Biri şarkı istediğinde "yeni istek" bildirimi gösterilir.
- Boştayken slaytlar döner.
- Arka plan albüm rengine göre parlar.
- Ekranda iz kalmaması için (burn-in) sayfa 2 dakikada bir birkaç piksel kaydırılır.

### 6.3 Kiosk kurulumu ve kimliği

1. Admin, kontrol panelinde cihazı oluşturur ve **Provision** ile kurulum kodu alır (15 dakika geçerli).
2. Kiosk sayfası ilk açılışta cihaz kodu ve kurulum kodunu sorar.
3. Kiosk `POST /jukebox/kiosk/register` çağırır ve bir **credential** alır. Credential `localStorage['device_pwd']` içinde saklanır, kurulum kodu silinir.
4. Kiosk 12 saatte bir yeniden kayıt olarak credential süresini uzatır.
5. Kayıt reddedilirse kurulum ekranı tekrar açılır. Backend'e hiç ulaşılamazsa kiosk 5 saniyede bir yeniden dener.

Tarayıcılar sesli içeriğin kendiliğinden başlamasına izin vermediği için, açılışta bir **"başlat" ekranı** çıkar. Ekrana bir kez dokunmak gerekir.

Klavyede **D** tuşu hata ayıklama panelini açar.

### 6.4 Çalma akışı

- Sıradaki ilk şarkı çalınır. Sıra boşsa `POST /jukebox/autoplay/trigger` çağrılır.
- Çalan şarkının %80'i geçildiğinde sıra hâlâ boşsa autoplay erkenden tetiklenir. Böylece şarkılar arasında sessizlik olmaz.
- Şarkı başlayınca `POST /jukebox/kiosk/now-playing` ile backend'e bildirilir.
- İlerleme şu kaynaklardan, bu öncelik sırasıyla okunur:
  1. Spotify SDK
  2. Backend'in Spotify'dan aldığı çalma durumu
  3. `<audio>` etiketi
  4. Saat farkı
- Şarkı bitince sıradaki başlar.
- Spotify SDK tarayıcıda çalışamazsa (DRM desteği yoksa) sessizce Spotify Connect'e geçilir.
- Spotify hesabı bağlı değilse, Premium değilse veya izinler eksikse bağlantı ekranı gösterilir.

---

## 7. Mobil uygulama (`mobile`)

### 7.1 Ne işe yarar?

RadioTEDU'nun resmi mobil uygulamasıdır. Canlı radyo, podcast, jukebox kontrolü, liderlik tablosu, oyunlar, etkinlikler ve market tek uygulamadadır. Android Auto desteği vardır; iOS projesi iskelet halindedir.

### 7.2 Teknoloji ve komutlar

- React Native 0.76.9, React 18, TypeScript.
- **Navigasyon:** `@react-navigation` (alt sekmeler ve yığın).
- **Ses:** `react-native-track-player` (arka plan çalma, kilit ekranı, bildirim).
- **Diğer:** axios, socket.io-client, AsyncStorage, i18next, fast-xml-parser (RSS), react-native-image-picker (avatar).
- Push bildirimi, Firebase ve uygulama içi QR tarayıcı **yoktur**.

| Komut | Ne yapar |
|---|---|
| `npm start` | Metro paketleyici |
| `npm run android` | Telefon sürümünü çalıştırır (`mobileDebug`) |
| `npm run android:auto` | Araç sürümünü çalıştırır (`automotiveDebug`) |
| `npm run ios` | iOS (yapılandırma eksik, bkz. 7.7) |
| `npm run lint`, `npm test`, `npm run typecheck` | Kontroller |

APK üretmek için `mobile/android` içinde:

```bash
./gradlew assembleMobileDebug assembleAutomotiveDebug
```

### 7.3 Uygulamanın yapısı

**Başlangıç (`App.tsx`):**
- Dil sistemi kurulur.
- Oynatıcı ayarlanır.
- Podcast'ler önceden yüklenir.
- Android Auto kataloğu hazırlanır.
- İlk açılışta bir **gizlilik onayı ekranı** gösterilir.

**Alt sekmeler:**

| Sekme | Ekran | İçerik |
|---|---|---|
| Ana sayfa | `HomeScreen` | Puan kartları, kısayollar (Odak, Etkinlikler, Oyunlar, Market), yaklaşan etkinlikler |
| Radyo | `RadioScreen` | 4 kanal (RadioTEDU, Classic, Jazz, Lo-Fi), kalite seçimi, son çalanlar |
| Podcast | `PodcastScreen` | Bölüm listesi, uygulama içinde çalma |
| Jukebox | `JukeboxScreen` | Kiosk'a bağlanma, arama, şarkı ekleme, oylama |
| Sıralama | `LeaderboardScreen` | Toplam/aylık, kategorilere göre liderler |

Diğer ekranlar:
- `PlayerScreen`: tam ekran oynatıcı.
- `ProfileScreen`: avatar, istatistik, favoriler. Adminler için podcast akışı yönetimi de buradadır.
- `EventsScreen`, `GamesScreen`, `MarketScreen`.
- 5 oyun: Yılan, Hafıza, Tetris, Ritim, Kelime.
- `FocusScreen`: Pomodoro sayacı ve fon müziği.
- `LanguageScreen`, `PrivacyScreen`.
- Giriş ve kayıt ekranları.

**Klasörler (`src/`):**

| Klasör | İçerik |
|---|---|
| `screens/` | Bütün ekranlar |
| `components/` | `MiniPlayer` (her ekranda alttaki oynatıcı), `GlobalHeader`, `AuthGuard` |
| `context/` | `AuthContext` (kullanıcı, token), `ChannelContext` (yayını açık kanallar), `MetadataContext` (çalan şarkı bilgisi) |
| `services/` | `api.ts` (axios istemcisi), `config.ts` (adresler), `playbackQueue.ts` (oynatıcı sırası), `podcastService.ts`, `gamificationService.ts`, `carBridge.ts` (Android Auto köprüsü) ve diğerleri |
| `data/radioChannels.ts` | Radyo kanalları ve yayın adresleri |
| `i18n/` | 6 dil: tr, en, de, nl, ru, ar (Arapça sağdan sola) |
| `privacy/` | Gizlilik onayı ve anonim kurulum kimliği |
| `theme/theme.ts` | Renkler (RadioTEDU kırmızısı `#E31E24`, koyu tema) |

### 7.4 Backend bağlantısı

- **Adresler** (`services/config.ts`):
  - Geliştirmede `http://127.0.0.1:3000/api/v1`. Fiziksel telefonda bu adres telefonun kendisini gösterir; muhtemelen `adb reverse tcp:3000 tcp:3000` gerekir.
  - Canlıda `https://radiotedu.com/jukebox/api/v1` ve Socket.IO yolu `/jukebox/socket.io`.
- **Token'lar** AsyncStorage'da düz metin olarak tutulur. 401 alınınca refresh token ile otomatik yenilenir.
- **Misafir modu:** Misafir, isim girilerek backend'de gerçek bir misafir kullanıcı olarak oluşturulur. Jukebox kullanabilir; market, oyun ve etkinlik için üye olması gerekir.

### 7.5 Radyo ve podcast

- **Radyo:**
  - Kanallar `https://stream.radiotedu.com/<kanal>?q=low|medium|high` adresinden çalınır.
  - Çalan şarkı bilgisi yayının ICY meta verisinden okunur; kapak resmi iTunes'tan aranır.
  - Yayını açılmayan kanallar listeden gizlenir.
- **Podcast:**
  - Uygulama üç RadioTEDU podcast'inin RSS akışını **doğrudan** çeker.
  - RSS çalışmazsa backend'in `/podcasts` uç noktası kullanılır.

### 7.6 Jukebox (mobil)

- **QR ile katılma:** Uygulama içinde QR tarayıcı yoktur. Telefonun kamerası kiosk'taki QR'ı okur, `radiotedu://jukebox/<CIHAZKODU>` bağlantısı uygulamayı açar.
- **Kod yoksa** uygulama sırayla şunları dener: son kullanılan kiosk, cihaz listesindeki ilk cihaz, cihaz seçme penceresi.
- **Şarkı ekleme ve oylama** web panelindekiyle aynı API'leri kullanır.
- **Giriş yapmamış** biri şarkı eklemek isterse "Ücretsiz Şarkı Hakkı!" penceresinde isim girip misafir olur.

### 7.7 Android Auto ve iOS

**Android Auto:**
- İki Android sürümü (flavor) vardır:
  - `mobile`: telefona kurulur.
  - `automotive`: araç ekranı zorunludur.
- Araç tarafı `android/app/src/main/java/com/radiotedumobile/car/RadioTeduCarService.kt` içindedir. Bu servis müziği **JavaScript olmadan**, yerel ExoPlayer ile çalar. Amaç, uygulama kapalıyken araçtan açıldığında takılmayı önlemektir.
- Araçta dört kategori görünür: Canlı Radyo, Podcast'ler, Sıralamalar, Jukebox (sadece dinleme).
- JavaScript tarafı kataloğu `carBridge.ts` ile yerel koda aktarır.
- Test adımları `mobile/docs/ANDROID_AUTO.md` içinde.

**iOS:** Proje iskeleti var ama şunlar eksik:
- arka planda çalma izni (`UIBackgroundModes`)
- `radiotedu://` bağlantı şeması
- kamera/galeri izin metinleri

Mobilin ayrıntılı dokümanları `mobile/docs/` içinde:
- `ANDROID_AUTO.md`
- `ANDROID_AUTO_DESIGN.md`
- `JUKEBOX_ANALYSIS.md`
- `SECURITY_REVIEW.md`
- `RELEASE_CHECKLIST.md`
- `PRIVACY_DATA_PLAN.md`

---

## 8. Uçtan uca akışlar

### 8.1 Yeni bir kiosk kurmak

1. Admin, kontrol panelinde **Kiosk cihazları** sekmesinde cihazı oluşturur (ör. kod `KOLEJ`, ad, konum, parola).
2. Gerekirse **Spotify uygulama bilgilerini** girer ve bu kiosk için bir Spotify Premium hesabı bağlar.
3. **Provision** ile kurulum kodunu alır.
4. Kiosk bilgisayarında tarayıcı `https://radiotedu.com/jukebox/kiosk/?code=KOLEJ` adresine açılır. Kurulum kodu girilir.
5. Ekrana bir kez dokunularak çalma başlatılır. Bundan sonra kiosk kendi credential'ını kendisi yeniler.
6. Spotify başka bir hoparlörde çalacaksa admin **Spotify çıkışları** sekmesinde hedef cihazı seçer.

### 8.2 Bir öğrencinin şarkı eklemesi

```mermaid
sequenceDiagram
    participant O as Öğrenci (telefon)
    participant B as Backend
    participant K as Kiosk
    participant S as Spotify

    O->>K: QR kodu okutur
    O->>B: POST /auth/guest {display_name}
    O->>B: POST /jukebox/connect {device_code}
    B-->>O: cihaz + sıra
    O->>B: Socket.IO join_device
    O->>B: GET /jukebox/songs?search=...
    B->>S: Spotify araması + içerik filtresi
    B-->>O: sonuçlar
    O->>B: POST /jukebox/queue {device_id, spotify_uri}
    B->>B: kota, tekrar, filtre, şarkı sözü kontrolü
    B-->>O: 201
    B-->>K: queue_updated (Socket.IO)
    B-->>O: queue_updated (Socket.IO)
    K->>B: POST /jukebox/kiosk/now-playing
    B->>S: şarkıyı kiosk'un Spotify cihazında başlat
```

### 8.3 Oylama ve atlama

- Bir kullanıcı `POST /jukebox/vote` ile oy verir.
- Backend sıra öğesinin puanını yeniden hesaplar, şarkının ve ekleyen kişinin puanını günceller, herkese `queue_updated` yayınlar.
- Puan −5'e düşerse:
  - çalan şarkı atlanır (`song_skipped`), kiosk sıradakine geçer;
  - bekleyen şarkı sıradan atılır (`song_rejected`), kiosk "DJ scratch" animasyonu gösterir.

### 8.4 Sıra boşalınca

1. Kiosk `POST /jukebox/autoplay/trigger` çağırır.
2. Backend, cihazın yedek listesinden ya da radyo profilinin listesinden **en az çalınan** uygun şarkıyı seçip sıraya ekler.
3. Profil tanımlıysa araya jingle ve reklam eklenir.

---

## 9. Testler ve CI

### 9.1 Test komutları

| Paket | Komutlar |
|---|---|
| `backend` | `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` |
| `jukebox-web-controller` | `npm run lint`, `npm test`, `npm run build` |
| `kiosk-web` | `npm run lint`, `npm test` |
| `mobile` | `npm run lint`, `npm test -- --runInBand`, `npm run typecheck` |
| `e2e` | `npm test` (çalışan bir backend ve test veritabanı ister) |

### 9.2 Uçtan uca test (`e2e/`)

Playwright testi `tests/jukebox-flow.spec.ts` tek bir senaryoyu baştan sona dener:

1. Kiosk açılır ve QR kodunda cihaz kodu görünür.
2. Bir misafir QR bağlantısıyla katılır ve bir şarkı ekler.
3. Misafir ikinci şarkıyı eklemeye çalışınca `GUEST_LIMIT_REACHED` alır.
4. Aynı kişi üye olarak giriş yapar, ikinci şarkıyı ekler ve artı oyla şarkıyı öne geçirir.
5. Kiosk ekranında değişiklik anında görünür.

`global-setup.mjs` test veritabanına bir test kiosk'u (`E2E-ROOM`), bir üye ve iki şarkı ekler. **Gerçek veritabanına karşı çalıştırılmamalıdır**; tabloları temizler.

Playwright sadece kontrol panelini başlatır. Backend'in 3000 portunda zaten çalışıyor olması gerekir.

### 9.3 GitHub Actions

| İş akışı | Ne zaman | Ne yapar |
|---|---|---|
| `ci.yml` | `main` dalına push ve PR | Dört paket için lint, test, build ve `npm audit`. Postgres ve Redis ile E2E testi. Gitleaks (sızmış sır taraması) ve Semgrep (statik güvenlik analizi). |
| `nightly.yml` | Her gece 02:00 UTC | Trivy ile Dockerfile ve imaj taraması, OSV-Scanner ile tüm lock dosyalarının taraması, OWASP ZAP ile çalışan uygulamaya temel saldırı taraması |
| `codeql.yml` | Push, PR ve her pazartesi | GitHub CodeQL kod analizi |
| `dependabot.yml` | Haftalık | Paketler için güncelleme PR'ları |

Android APK derlemesi CI'da **yoktur**; elle yapılır.

`osv-scanner.toml` gece taramasında geçici olarak yok sayılan üç açığı listeler. Hepsi sadece test ve derleme araçlarını etkiler ve 2027-02-01'de süresi dolar.

---

## 10. Dağıtım (canlıya alma)

### 10.1 Canlı ortam (Windows + IIS)

Canlı sistem bir Windows sunucuda çalışır:

```text
İnternet → IIS (radiotedu.com) → /jukebox/* kuralları → Node backend (port 3000)
                                                         ├─ PostgreSQL
                                                         └─ Memurai (Redis uyumlu, port 6380)
```

- **Servis:** Backend, WinSW ile `RadioTEDU-Jukebox` adlı bir Windows servisi olarak `node dist/server.js` komutunu çalıştırır.
- **Yönlendirme:** IIS kuralları `C:/inetpub/wwwroot/web.config` içindedir. API isteklerinde `/jukebox` öneki silinir. Socket.IO isteklerinde önek korunur (`JUKEBOX_SUBDIR_SOCKET_PROXY` kuralı).
- **Loglar:** `C:/ProgramData/RadioTEDU/jukebox/logs` klasöründedir.

**Güncelleme adımları.** Eski backend'den ilk geçiş için güncel ve eksiksiz liste `backend/Windows-Deployment.md` içindedir. Aşağıdakilerin ötesinde o liste şunları da içerir:
- `/api/v1/auth/web/*` ve `/api/v1/economy/*` adreslerini hangi uygulamanın karşıladığının kontrolü
- production'da zorunlu `SPOTIFY_ENCRYPTION_KEY`
- kontrol panelinin `VITE_APP_BASE_PATH=/jukebox/` ile derlenip IIS klasörüne kopyalanması
- canlı veritabanında şema karşılaştırması

Özetle:

1. Veritabanı yedeği alın:
   ```bash
   pg_dump --format=custom ...
   ```
   Arşivin sağlam olduğunu kontrol edin:
   ```bash
   pg_restore --list <dosya>
   ```
2. `.env` dosyasını kontrol edin:
   - Sırlar en az 32 karakter olmalı.
   - `REDIS_URL` tanımlı olmalı.
   - `PUBLIC_BASE_PATH=/jukebox` olmalı.
   - `CORS_ORIGINS` doğru adresleri içermeli.
3. `backend/` içinde bağımlılıkları kurup derleyin:
   ```bash
   npm ci
   npm run build
   ```
4. Kontrol paneli değiştiyse onu da derleyin. Canlıda panel backend'den değil, IIS'in `/jukebox/` klasöründen sunulur. Bu yüzden `/jukebox/` yoluyla derlenip `dist/` içeriği o klasöre kopyalanmalıdır:
   ```powershell
   cd jukebox-web-controller
   $env:VITE_APP_BASE_PATH = '/jukebox/'
   $env:VITE_PUBLIC_BASE_PATH = '/jukebox'
   npm ci
   npm run build
   ```
5. İlk geçişte veritabanını yükseltin. Bu veritabanında `npm run migrate` **çalıştırmayın**:
   ```bash
   npm run db:upgrade-legacy
   ```
6. Servisi yeniden başlatın:
   ```powershell
   Restart-Service -Name 'RadioTEDU-Jukebox'
   ```
7. Kontrol edin:
   - `/jukebox/health/live` ve token ile `/jukebox/health/ready`
   - kontrol panelinde giriş
   - kiosk kaydı ve Socket.IO
   - bir kiosk'ta Spotify çalma

**Geri alma:** Önceki commit'e dönün, yeniden derleyin, servisi yeniden başlatın. Veritabanı değişiklikleri sadece ekleme yaptığı için geri almak gerekmez.

Bakım için jukebox'ı geçici kapatma adımları `docs/jukebox-live-toggle-runbook.md` içindedir.

### 10.2 Docker

`backend/Dockerfile`, Node 22 Alpine üzerinde çok aşamalı bir imaj üretir. Son imaja `ffmpeg` (ffprobe için) eklenir.

`backend/docker-compose.yml` üç servis açar:

| Servis | Dış port |
|---|---|
| `app` | 3100 |
| `db` (Postgres 17) | 5434 |
| `redis` | 6380 |

Dikkat edilecekler:
- Konteyner açılırken migration **çalışmaz**. Elle çalıştırmak gerekir.
- `kiosk-web` ve kontrol paneli imaja konmaz. Docker'da `/kiosk` ve `/controller` adresleri bu haliyle çalışmaz.

Docker şu an yerel geliştirme ve gece güvenlik taraması içindir; canlı ortam Docker kullanmıyor.

---

## 11. Doküman dizini

**Güncel ve önemli:**

| Dosya | İçerik |
|---|---|
| `backend/README.md` | Backend mimarisi ve komutlar |
| `backend/Windows-Deployment.md` | Canlı sunucuya kurulum ve güncelleme |
| `backend/docs/openapi.json` | Otomatik üretilen API şeması |
| `docs/guvenlik-taramasi-2026-11-02.md` | Birleştirilmiş backend'in güvenlik taraması ve bulguların durumu |
| `docs/backend-karsilastirma-raporu.md` | Eski ve yeni backend karşılaştırması (yeni backend henüz `backend-refactor/` adındayken yazıldı) |
| `docs/radiotedu-hesap-endpointleri.md` | radiotedu.com hesap sayfasının kullandığı uç noktalar ve backend'deki karşılıkları |
| `docs/jukebox-live-toggle-runbook.md` | Canlıda jukebox'ı açma/kapama |
| `docs/codex-sunucu-envanter-promptu.md` | Canlı sunucunun envanterini çıkarmak için salt okunur ajan talimatı |
| `SECURITY.md` | Güvenlik önlemleri özeti |
| `mobile/docs/*` | Mobil, Android Auto, güvenlik ve yayın kontrol listesi |

**Tarihsel** (eski backend'i veya ilk tasarımı anlatır, bazı bilgiler artık geçerli değil):

| Dosya | İçerik |
|---|---|
| `docs/01` ... `07-*.md` | İlk tasarım: özet, veri modeli, API, jukebox algoritması, WordPress, mobil ekranlar, güvenlik |
| `docs/08-full-project-technical-report.md` | 2026-05 tarihli kapsamlı teknik rapor |
| `docs/endpoint-envanteri.md`, `docs/ui-component-envanteri.md`, `docs/component-api-audit.md` | Eski uç nokta ve bileşen envanterleri |
| `docs/games-akis-ve-baglantilari.md` | Mobil oyun akışı |
| `docs/backend-refactor-progress.md` | Yeniden yazım sürecinin günlüğü |
| `docs/pre-live-release-checklist.md` | Eski canlıya çıkış listesi (2026-11-02'den beri geçersiz) |
| `docs/verification-2026-06-24.md` | v1.0 doğrulama kayıtları (bazı komutlar artık yok) |
| `docs/plans/`, `docs/superpowers/` | Özellik tasarımları ve uygulama planları |
| `BACKEND_CHANGES_PENDING.md`, `Kiosk App Setup & Build.md` | Çok eski notlar |
| `.planning/` | GSD planlama durumu; v1.0 tamamlanmış ve arşivlenmiş |

---

## 12. Bilinen sorunlar ve dikkat edilecekler

Bu liste doküman yazılırken kodda görülenlerdir. Önem sırasına göre:

1. **Migration dosyasındaki log satırı (düzeltildi, 2026-11-04).**
   - **Sorun:** `backend/prisma/migrations/20261102000000_legacy_parity_tables/migration.sql` dosyasının ilk satırı SQL değil, bir dotenv log satırıydı (`◇ injected env (17) from .env ...`). Bu satır commit `bceb396` içinde de vardı.
   - **Etkisi:** Boş bir veritabanında `npm run migrate` hata verirdi.
   - **Düzeltme:** Satır silindi. Dört migration'ın boş bir şemada hatasız çalıştığı ve 49 tablo oluşturduğu doğrulandı.
   - **Dikkat:** Bu migration'ı satır silinmeden önce `prisma migrate` ile uygulamış bir veritabanı varsa, sağlama toplamı (checksum) değiştiği için Prisma uyarı verir. Canlı ve yerel veritabanları `db:upgrade-legacy` ile yükseltildiği için etkilenmez.
2. **Git geçmişinde veritabanı parolası.** `docs/guvenlik-taramasi-2026-11-02.md` (B1) bir veritabanı parolasının eski bir dokümanda bulunduğunu, dosyadan silindiğini ama git geçmişinde kaldığını yazıyor. Parolanın değiştirilmesi gerekir.
3. **Mobil token'lar düz metin.** Token'lar AsyncStorage'da tutuluyor. `react-native-keychain` önerilmiş ama yapılmamış.
4. **API adresi IIS'e bağımlı.** Kiosk, mobil ve kontrol paneli canlıda API'yi `/jukebox/api/v1/...` adresinden çağırıyor; backend ise API'yi sadece `/api/v1` altında sunuyor. Bu, IIS'in `/jukebox` önekini silmesi sayesinde çalışıyor. Oturum çerezleri `/jukebox` yoluna bağlı olduğu için önekli adres şart: kontrol paneli 2026-11-04'e kadar `/api/v1` adresini çağırıyordu, bu yüzden çerezler gönderilmiyordu (düzeltildi). IIS kuralları değişirse bunlar bozulur.
5. **Docker eksik.** Compose dosyası migration çalıştırmıyor ve kiosk/kontrol paneli dosyalarını içermiyor.
6. **`.env.example` (düzeltildi, 2026-11-04).** `TRUST_PROXY_HOPS` eklendi, Postgres ve Redis portları compose dosyasıyla eşitlendi.
7. **Adminler sırayı oturumsuz okuyamaz.** `GET /jukebox/queue/:id` ve Socket.IO `join_device` için adminlerin de cihaza bağlanmış olması gerekir. Bu bilinçli bir tercih.
8. **Kullanılmayan alanlar ve kodlar:**
   - Sonuç vermeyen alanlar ve tablolar:
     - `devices.password` sütunu hâlâ yazılıyor ama kimlik doğrulamada kullanılmıyor.
     - `qr_rewards.max_claims_per_user` kullanılmıyor.
     - `comments` ve `comment_reports` tablolarını hiçbir modül kullanmıyor.
   - Mobilde hiçbir yerden çağrılmayan kodlar:
     - `sendListeningHeartbeat` (dinleme puanı bu yüzden mobilden kazanılmıyor)
     - `usePlayerStore`
     - Android Auto'daki JS komut yolu
9. **Mobil eksikleri:**
   - Push bildirimi, uygulama içi QR tarayıcı ve https bağlantıları (App Links) yok.
   - Kamera izni var ama kullanılmıyor.
   - Çoğu ekran sabit Türkçe metin kullanıyor; i18n sadece bir kısmında.
   - iOS yayına hazır değil.
10. **Eski dokümanlar.** `docs/verification-2026-06-24.md` ve `.planning/` eski backend'i (`schema.sql`, `npm run db:migrate`) anlatıyor. `AGENTS.md` var olmayan `.planning/REQUIREMENTS.md` dosyasını gösteriyor. Asıl dosya `.planning/milestones/v1.0-REQUIREMENTS.md`.
11. **Kiosk'ta bozuk Türkçe karakterler.** `kiosk-web/app.js` içinde bazı log metinleri ve en altta yorum satırına alınmış eski bir fonksiyon bozuk karakter (mojibake) içeriyor. Görsel bir sorun değil, ama temizlenebilir.

---

## 13. Sözlük

| Terim | Anlamı |
|---|---|
| **Kiosk** | Ortak alandaki ekran ve hoparlör; `kiosk-web` sayfasını açan bilgisayar ya da tablet |
| **Cihaz kodu** (`device_code`) | Kiosk'un kısa adı, ör. `KOLEJ`. QR bağlantısında `?code=` olarak geçer. |
| **Provisioning code** | Admin'in ürettiği 15 dakikalık tek kullanımlık kiosk kurulum kodu |
| **Kiosk credential** | Kiosk'un kayıttan sonra aldığı ve 24 saatte bir yenilediği gizli anahtar |
| **Device session** | Bir kullanıcının bir kiosk'a bağlı olduğunu gösteren kayıt |
| **Süper oy** | Üyelerin günde bir kez kullanabildiği +3 puanlık oy |
| **Autoplay** | Sıra boşken sistemin otomatik eklediği şarkı |
| **Radyo profili** | Otomatik çalma listesi, jingle sıklığı ve reklam aralığını belirleyen ayar seti; kiosk'lara atanır |
| **Jingle / Ad** | Şarkı aralarına eklenen radyo jeneriği / reklam kaydı (`asset_role`) |
| **Spotify Connect** | Spotify'ın, çalmayı başka bir cihazda (ör. bilgisayardaki Spotify uygulamasında) başlatma özelliği |
| **Web Playback SDK** | Spotify'ın tarayıcıyı bir Spotify cihazına çeviren kütüphanesi |
| **LRCLIB** | Ücretsiz, zaman damgalı şarkı sözü servisi (`lrclib.net`) |
| **Leader lease** | Birden fazla sunucu örneği varken zamanlanmış görevi sadece birinin çalıştırması için Redis kilidi |
| **Composition root** | Bütün bağımlılıkların tek bir dosyada oluşturulup birbirine bağlandığı yer |
| **Port / Adapter** | Servisin ihtiyaç duyduğu arayüz (port) ve onun gerçek uygulaması (adapter, `infra/` klasörü) |
| **PUBLIC_BASE_PATH** | Uygulamanın sitede bulunduğu alt yol; canlıda `/jukebox` |
| **SSRF** | Sunucuyu iç ağdaki adreslere istek atmaya kandırma saldırısı; podcast akışı eklerken engellenir |
