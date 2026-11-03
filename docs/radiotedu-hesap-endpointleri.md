# RadioTEDU hesap sistemi endpointleri

**Kaynak:** radiotedu.com'un herkese açık tema betiği (`wp-content/themes/radiotedu/assets/js/app.js`), 2026-11-02'de incelendi. Sunucu kodu görülmedi; bazı HTTP yöntemleri koddan çıkarımdır.

**Base URL:** `https://radiotedu.com/api/v1/` (sitede `accountBase`; yedek olarak `/jukebox/api/v1/`). Bu adres canlıda jukebox backend'ine gidiyor. Kimliksiz bir denemede `GET auth/web/session` 401 döndü, yani endpoint canlıda mevcut.

**Ortak kurallar**
- Oturum cookie ile tutulur; istekler `credentials: 'same-origin'` ile gönderilir.
- GET ve HEAD dışındaki isteklerde `X-RadioTEDU-CSRF` başlığı gönderilir. Değeri `auth/web/session` veya `auth/web/refresh` yanıtındaki `csrf_token` alanından alınır.
- Bir istek 401 alırsa site önce `auth/web/refresh` çağırır, sonra isteği bir kez tekrarlar.

"Repoda" sütunu bu repodaki `backend/` klasörünü ifade eder.

## Kimlik / oturum (web)

| Yöntem | Endpoint | Açıklama | Repoda |
|---|---|---|---|
| POST | `auth/web/login` | E-posta veya kullanıcı adı ve şifre ile giriş | Yok (`auth/login` var) |
| POST | `auth/web/register` | Kayıt | Yok (`auth/register` var) |
| GET | `auth/web/session` | Aktif oturum: `user`, `csrf_token` | Yok |
| POST | `auth/web/refresh` | Oturumu yeniler | Yok (`auth/refresh` var) |
| POST | `auth/web/logout` | Çıkış | Yok (`auth/logout` var) |
| POST | `auth/web/erp-exchange` | ERP dönüşündeki `{ code }` (`erp_code`) değerini oturuma çevirir | Yok |
| POST | `auth/erp-link/login/start` | ERP girişini başlatır; `{ return_uri }` alır, `authorization_url` döner | Yok |

## Profil

| Yöntem | Endpoint | Açıklama | Repoda |
|---|---|---|---|
| GET | `profile/me` | Profil bilgileri | Var |
| PUT | `profile/me` | Profil güncelleme | Kısmen (repoda PATCH) |
| PUT | `profile/identity` | Kimlik bilgileri, ör. `display_name` | Yok |
| POST | `profile/avatar` | Avatar yükleme (FormData) | Yok (`users/me/avatar` var) |
| GET | `profile/destinations` | Hesap sayfasındaki yönlendirme bağlantıları | Yok |

## Kütüphane

| Yöntem | Endpoint | Açıklama | Repoda |
|---|---|---|---|
| GET | `profile/library` | Favoriler ve dinleme ilerlemesi | Var |
| PUT / DELETE | `profile/favorites/:kind/:id` | Favori ekler / kaldırır | Var |
| PUT | `profile/progress/:id` | Bölüm ilerlemesini kaydeder | Var |
| GET / POST / DELETE | `profile/history` | Dinleme geçmişi | Var |

## Puanlar

| Yöntem | Endpoint | Açıklama | Repoda |
|---|---|---|---|
| POST | `economy/listening/start` | Doğrulanmış dinlemeyi başlatır | Yok |
| POST | `economy/listening/heartbeat` | Dinleme süresini bildirir | Yok (`gamification/listening/heartbeat` var) |

## Sitenin kendi sayfaları (API değil)

| Adres | Açıklama |
|---|---|
| `/erp/login` | ERP giriş sayfası |
| `/profilim/?hesap=giris&return_to=/...` | Giriş penceresini doğrudan açar; girişten sonra `return_to` adresine döner. Yalnızca `/` ile başlayan, aynı sitedeki yolları kabul eder. |
| `/profilim/?hesap=kayit` | Kayıt sekmesini açar |

## Not

Repodaki birleşik backend'de `auth/web/*`, `auth/erp-link/*`, `profile/identity`, `profile/destinations`, `profile/avatar` ve `economy/*` yok. Bu backend bu haliyle canlıya çıkarsa radiotedu.com'daki hesap girişi bozulur. Önce sunucuda çalışan bu kodun repoya alınması gerekiyor.
