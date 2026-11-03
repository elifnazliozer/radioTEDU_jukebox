# Güvenlik taraması ve testler (2026-11-02)

**Kapsam:** Birleştirilmiş `backend/` (Prisma backend), `jukebox-web-controller/`, `kiosk-web/`, `mobile/`, `e2e/`. Taramalar bu bilgisayarda, yerel veritabanıyla yapıldı. Canlı sunucu taranmadı.

## Yapılan kontroller

| Kontrol | Sonuç |
|---|---|
| `npm audit` (5 paket) | Yüksek veya kritik bulgu yok. Backend, controller ve kiosk'ta production bağımlılığında açık yok; geliştirme araçlarında orta seviye bulgular var (ESLint/minimatch). Mobilde 18 orta ve 4 düşük seviye bulgu var; hepsi React Native build araçlarında ve major yükseltme gerektiriyor (bilinen madde). |
| Secret taraması (regex; çalışma ağacı ve tüm git geçmişi) | 1 gerçek bulgu (aşağıda B1). Diğer eşleşmelerin hepsi test veya örnek değer. |
| Tehlikeli kalıplar (eval, child_process, innerHTML, yönlendirme, cookie, JWT) | Sorun yok. ffprobe kabuksuz `spawn` ile çalışıyor; kiosk `innerHTML` değerleri escape ediliyor; JWT HS256'ya sabit ve imza sabit zamanlı karşılaştırılıyor. |
| Lint / typecheck / build / test | Hepsi geçti. Backend 206 test (33 dosya), controller 49, kiosk 57, mobil 36. Mobil lint 91 uyarı verdi, hata yok. |
| Canlı sondalar (48 adet, `localhost:3000`) | 48/48 geçti (düzeltmelerden sonra). Kapsam: güvenlik başlıkları, CORS, admin yetkisi, sahte ve `alg=none` JWT, IDOR, kiosk token, rol enjeksiyonu, dizin gezinme, SQL enjeksiyonu, açık yönlendirme, socket kimliği, brute-force koruması, hatalı ve büyük gövde. |
| Kod incelemesi (iki bağımsız ajan) | Oyunlaştırma ve kütüphane modülleri; kimlik, Spotify, cihaz/kiosk, dosya yükleme ve SSRF. |

Semgrep, gitleaks, OSV-Scanner, Trivy ve ZAP bu bilgisayarda kurulu değil; CI ve nightly iş akışlarında çalışıyor.

## Bulgular ve durum

| # | Önem | Bulgu | Durum |
|---|---|---|---|
| B1 | Orta | Yerel veritabanı parolası herkese açık GitHub reposunda (`docs/verification-2026-06-24.md`, ilk commit'ten beri). PostgreSQL ağdan bağlantı kabul etmiyor (pg_hba ve güvenlik duvarı), bu yüzden etkisi sınırlı. | Dokümandan kaldırıldı. **Parola değiştirilmeli**, çünkü git geçmişinde hâlâ duruyor. |
| B2 | Yüksek | Refresh token'lar bcrypt ile saklanıyordu. bcrypt girdinin yalnızca ilk 72 baytına bakıyor ve bu baytlar bir kullanıcının tüm token'larında ortak. Sonuç: çalınan token rotasyondan ve çıkıştan sonra da 30 gün geçerliydi; yeniden kullanım tespiti çalışmıyordu. Eski backend'de de vardı. | **Düzeltildi:** HMAC-SHA256 ve tam eşleşme; regresyon testi eklendi. Eski oturumlar bir kez yeniden giriş ister. |
| B3 | Yüksek | Oyun puanı günlük sınırı her gece İstanbul saatiyle 00:00–03:00 arasında çalışmıyordu (UTC/İstanbul gün penceresi uyuşmazlığı). Bu sırada sınırsız harcanabilir puan kazanılabiliyordu. | **Düzeltildi:** pencere İstanbul gece yarısından başlıyor; test eklendi. |
| B4 | Orta-yüksek | `trust proxy` ayarı yoktu. IIS arkasında herkes aynı IP sayılıyor, bu yüzden tek bir kişi herkesin girişini ve API'sini kilitleyebilirdi. Eski backend'de bu ayar vardı. | **Düzeltildi:** `TRUST_PROXY_HOPS` (varsayılan 1, eskisiyle aynı). |
| B5 | Orta | İstek logları `Set-Cookie` içindeki access/refresh token'larını ve Spotify callback'teki `code`/`state` değerlerini yazıyordu. | **Düzeltildi:** loglarda yalnızca method, path ve durum kodu var; doğrulandı. |
| B6 | Orta | Bozuk JSON ve 1 MB'tan büyük gövde 400/413 yerine 500 dönüyordu (yanlış durum kodu ve log gürültüsü). | **Düzeltildi:** test eklendi. |
| B7 | Düşük-orta | Autoplay limiti kimlik doğrulamadan önce çalışıyor ve herkese açık cihaz ID'si ile anahtarlanıyordu. Kimliği olmayan biri kiosk'un otomatik çalmasını durdurabiliyordu. | **Düzeltildi:** yalnızca başarılı istekler sayılıyor. |
| B8 | Düşük | Girişte görünen ad e-posta gibi seçilerek başka bir hesabın girişi bozulabiliyordu. Eski backend'de de vardı. | **Düzeltildi:** `@` içeren tanımlayıcı yalnızca e-postayla eşleşiyor; görünen adla eşleşmede misafirler hariç ve sıra belirli. |
| B9 | Düşük | Kütüphane geçmişinde saniye alanlarının üst sınırı ve yazma hızı sınırı yoktu. Eski backend'de de vardı. | **Düzeltildi:** üst sınır ve kullanıcı başına dakikada 30 yazma. |
| B10 | Düşük | Dinleme puanı uç noktası eski backend'de hata yüzünden hiç puan vermiyordu; yenide veriyor ve gerçek dinlemeye bağlı değil (günde en fazla 288 puan). | **Karar bekliyor:** günlük sınır eklemek ya da kapatmak. |
| B11 | Düşük | Rate limit sayaçları her süreçte ayrı tutuluyor; eski backend Redis'te paylaşıyordu. Tek sunucuda sorun değil, birden fazla kopyada sınırlar katlanır. | **Karar bekliyor:** birden fazla kopya çalışacaksa Redis store. |
| H1 | Hata | Dosya yükleme bozuktu: depolama anahtarı noktaya izin vermiyordu, bu yüzden şarkı ve avatar yükleme 500 dönüyordu. | **Düzeltildi:** dizin gezinme ve gizli dosya korumaları korunarak; test eklendi. |
| H2 | Hata | Admin Spotify callback sayfasının CSP başlığında tırnak eksikti; bağlantı penceresi ana sayfaya haber veremiyordu. | **Düzeltildi.** |

## Sağlam bulunanlar (özet)

- **Oturum güvenliği:** JWT doğrulaması, httpOnly + `sameSite: strict` cookie'ler, Argon2id ve girişte otomatik hash yükseltme.
- **Spotify:** OAuth state ve PKCE doğru. `return_origin` izin listesine bağlı. Spotify sırları AES-256-GCM ile şifreleniyor.
- **Kiosk:** Kurulum kodları ve kimlikler hash'li saklanıyor, sabit zamanlı karşılaştırılıyor ve tek kullanımlık.
- **Erişim denetimi:** Kuyruk ve oy işlemleri cihaz oturumu gerektiriyor; socket odaları yetkiyle korunuyor.
- **Puan ve stok yarışları:** Market, QR ödül ve oyun skoru tarafında yarış durumu korumalı.
- **Dosya ve dış istekler:** Upload'larda tip tespiti ve boyut sınırları var; `/uploads` sandbox CSP ile sunuluyor. Podcast feed çekimi SSRF'ye karşı korumalı.
