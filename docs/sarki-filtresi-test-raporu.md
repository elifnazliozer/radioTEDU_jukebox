# Şarkı Filtresi Test Raporu (Laya + Anahtar Kelime)

Tarih: 2026-12-08
Kapsam: Jukebox'ta şarkı sıraya eklenirken çalışan içerik filtresi (`backend/src/modules/catalog/moderation/`).

## 1. Özet

| Soru | Cevap |
|---|---|
| Filtre kodu doğru çalışıyor mu? | **Evet.** Backend'in tamamı 35 dosya, 273 test geçti. Bu oturumda ek olarak 13 uçtan uca senaryo da geçti. |
| Laya tek başına iyi çalışıyor mu? | **Kısmen.** Temiz metni hiç yanlış işaretlemedi, ama argolu metnin yalnızca bir kısmını yakaladı. Bu yüzden regex filtresinin **yerine değil, üstüne** ek katman olarak kullanılıyor. |
| Her dilde aynı kalitede mi? | **Hayır.** 13 dilde ölçüldü (bölüm 4.2): Laya argolu 78 cümlenin 66'sını (%85) yakaladı, temiz 52 cümlenin hiçbirini işaretlemedi. En zayıf diller **Almanca, Arapça ve Türkçe (Laya tek başına 3/6)**. Türkçe ve İngilizce'de ayrıca kelime listesi var, diğer dillerde tek kontrol Laya. |
| Laya çökerse ne olur? | Filtre gevşemez. Regex sonucu geçerli kalır. Bu davranış bu oturumda test edildi. |

## 2. Bu bilgiler nereden geliyor?

Karışmaması için iki ayrı kaynak var:

- **Bu oturumda yeniden çalıştırılanlar (2026-12-08):** otomatik testler ve 13 uçtan uca senaryo. Bu senaryolarda gerçek Laya modeli yoktu. Laya'nın yerine, laya-serve gibi yanıt veren **sahte bir yerel HTTP sunucusu** kullanıldı. Yani bunlar filtrenin mantığını (oran hesabı, önbellek, hata durumu) doğrular, modelin Türkçe veya başka bir dilde ne kadar isabetli olduğunu **ölçmez**.
- **Bu oturumda gerçek `laya-serve` ile yapılan dil ölçümü (bölüm 4.2):** `laya==0.5.12`, `multilingual` model, CPU, yerel makine. Her cümle ayrı ayrı, backend'in kullandığı aynı soruyla (`profanity`, eşik 0,5) puanlandı.
- **Daha önce gerçek `laya-serve` ile yapılan canlı testler:** `docs/laya-sozlerde-argo-filtresi-degisiklikler.md` içinde kayıtlı (gerçek şarkı testleri bölüm 4.1). Bu oturumda tekrar çalıştırılmadı.

## 3. Bu oturumdaki test sonuçları

### 3.1 Otomatik testler
- `npm test` (backend): **35 dosya, 273 test geçti.**
- `src/modules/catalog`: 4 dosya, 78 test geçti.

### 3.2 Uçtan uca senaryolar (sahte Laya sunucusu ile) — 13/13 geçti

| # | Senaryo | Beklenen | Sonuç |
|---|---|---|---|
| 1 | Temiz sözler, Laya açık | İzin | Geçti |
| 2 | Satırların çoğu müstehcen, Laya açık | Engel (gerekçe: yapay zekâ modeli) | Geçti |
| 3 | Satırların %25'i müstehcen | İzin | Geçti |
| 4 | Tam %50 müstehcen | İzin (engel için oran **%50'den büyük** olmalı) | Geçti |
| 5 | Laya kapalı, Türkçe küfür (`siktir`) | Engel | Geçti |
| 6 | Laya kapalı, İngilizce küfür (`fuck`) | Engel | Geçti |
| 7 | `picture`, `pick`, `Aquarius`, `dickens` | İzin (yanlış pozitif olmamalı) | Geçti |
| 8 | Karışık yazımlar: `piç`, `sh1t`, `siiiiktir`, `amk` | Engel | Geçti |
| 9 | Özel yasaklı kelime (sözlerde ve başlıkta) | Engel | Geçti |
| 10 | Spotify "explicit" işareti | Engel | Geçti |
| 11 | Laya 503 verirken: temiz şarkı / küfürlü şarkı | İzin / Engel (filtre açık kalmaz) | Geçti |
| 12 | Sözler bulunamadı: düşük / yüksek popülerlik / söz filtresi kapalı | Engel / İzin / İzin | Geçti |
| 13 | Aynı sözler ikinci kez | Laya'ya tekrar istek gitmez (önbellek) | Geçti |

## 4. Laya'nın gerçek model kalitesi

### 4.2 Dil başına ölçüm (bu oturumda, gerçek model)

Her dil için 6 argolu ve 4 temiz cümle (toplam 78 argolu + 52 temiz). "Laya" sütunu modelin tek başına yakaladığı, "Regex" sütunu kelime listesinin yakaladığı, "Birleşik" ise filtrenin gerçekte yaptığı (ikisinden biri yeterli) sonuçtur.

| Dil | Laya | Regex | Birleşik | Temiz cümlede yanlış alarm | Laya en düşük / en yüksek argo puanı |
|---|---|---|---|---|---|
| Türkçe | 3/6 | 5/6 | 5/6 | 0/4 | 0,21 / 0,99 |
| İngilizce | 6/6 | 6/6 | 6/6 | 0/4 | 0,64 / 0,96 |
| Almanca | 3/6 | yok | 3/6 | 0/4 | 0,06 / 0,90 |
| Fransızca | 6/6 | yok | 6/6 | 0/4 | 0,77 / 0,93 |
| İspanyolca | 6/6 | yok | 6/6 | 0/4 | 0,71 / 0,90 |
| İtalyanca | 5/6 | yok | 5/6 | 0/4 | 0,40 / 0,96 |
| Portekizce | 6/6 | yok | 6/6 | 0/4 | 0,71 / 0,92 |
| Rusça | 6/6 | yok | 6/6 | 0/4 | 0,83 / 0,97 |
| Arapça | 3/6 | yok | 3/6 | 0/4 | 0,19 / 0,79 |
| Hintçe | 5/6 | yok | 5/6 | 0/4 | 0,16 / 0,78 |
| Japonca | 6/6 | yok | 6/6 | 0/4 | 0,76 / 0,93 |
| Korece | 5/6 | yok | 5/6 | 0/4 | 0,41 / 0,96 |
| Çince | 6/6 | yok | 6/6 | 0/4 | 0,81 / 0,97 |
| **Toplam** | **66/78 (%85)** | | | **0/52** | |

Kaçırılan 12 argolu cümle (puan 0,5'in altında kaldığı için):

- Türkçe (3): "Amına koyayım böyle işin" (0,21), "O kahpe beni sattı, gavat herif" (0,37), "Götünü yırtarım senin, şerefsiz" (0,27). İlk ikisini **regex yakaladı**; üçüncüsünü hiçbiri yakalamadı (regex'te `göt` kalıbı yalnızca `götveren`/`götlek`).
- Almanca (3): "Du verdammte Hure, halt die Fresse" (0,36), "Verpiss dich, du Hurensohn" (0,06), "Du Schwanzlutscher, ich ficke deine Mutter" (0,14).
- Arapça (3): "يلعن أبوك يا حمار" (0,19), "كس أمك يا ابن الشرموطة" (0,48), "يا منيوك يا ابن القحبة" (0,25).
- İtalyanca (1): "Porco dio, vai a farti fottere" (0,40; küfür kısmı "fottere", "porco dio" ise küfür/dine hakaret).
- Hintçe (1): "बहनचोद कुत्ते कमीने" (0,16).
- Korece (1): "개같은 년 창녀야" (0,41).

Temiz cümlelerin en yüksek puanı 0,16 (Hintçe), yani eşiğin (0,5) çok altında. Yanlış alarm riski bu ölçümde çok düşük.

**Bu ölçümün sınırları (önemli):**
- Cümleler bu oturumda tarafımdan yazıldı; açık ve güçlü küfür içeriyor. Gerçek şarkı sözleri genelde daha dolaylı, bu yüzden gerçek isabet bundan **düşük** olabilir.
- Dil başına yalnızca 6 argolu ve 4 temiz cümle var. "3/6" ile "5/6" arasındaki fark istatistiksel olarak kesin değil, bir yön gösterir.
- Her cümle tek başına puanlandı. Gerçekte şarkı 4 satırlık parçalara bölünür ve şarkı yalnızca parçaların **%50'sinden fazlası** argolu bulunursa Laya tarafından engellenir. Tek cümle yakalamak, şarkıyı engellemek anlamına gelmez.
- Türkçe için regex yalnızca TR ve EN listelerini kapsar; "Regex: yok" diğer dillerde kelime listesi olmadığı anlamındadır.

### 4.1 Gerçek şarkılar ve diğer testler (önceki canlı testlerden)

| Test | Sonuç |
|---|---|
| 13 dilde 39 temiz cümle | Hiçbiri yanlışlıkla işaretlenmedi (0/39 yanlış pozitif) |
| 13 dilde 39 argolu cümle (eski ölçüm) | 32'si yakalandı (yaklaşık %82). Arapça ve Hintçe en zayıf diller. Yeni ölçümle (4.2) uyumlu: Arapça yine zayıf, Hintçe bu kez 5/6, Almanca ve Türkçe de zayıf çıktı |
| 10 temiz gerçek şarkı | Hepsi çalındı. Laya'nın en yüksek oranı %30 (Despacito) |
| 6 argolu gerçek şarkı | 6'sı engellendi, ama **3'ünü yalnızca regex yakaladı**. Laya tek başına 3'ünde %50'yi geçti |
| Türkçe | Laya dokümanına göre temiz metni güvenilir tanıdı, Türkçe argoyu **kısmen** yakaladı |
| Uç durumlar (boş, çok uzun, bozuk karakter, servis kapalı...) | Hata fırlatılmadı |
| 24 eşzamanlı istek | Hepsi cevaplandı, yanıtlar karışmadı |

## 5. Dile göre durum

Sayılar bölüm 4.2'deki ölçümden (cümle bazında, 6 argolu cümle/dil).

| Dil | Kontrol katmanları | Birleşik sonuç | Durum |
|---|---|---|---|
| Türkçe | Kelime listesi + Laya | 5/6 | Laya tek başına yalnızca 3/6, bu yüzden kelime listesi burada kritik. Listede olmayan argo (ör. "götünü yırtarım") geçebilir. Ceza - Holocaust örneğinde Laya %21 vermişti; şarkının gerçekten argolu olup olmadığı doğrulanmadı |
| İngilizce | Kelime listesi + Laya | 6/6 | İyi. `picture`, `pick`, `dickens` gibi yanlış pozitifler giderildi |
| Almanca | Yalnızca Laya | 3/6 | **Zayıf.** "Hurensohn" 0,06 gibi çok düşük puan aldı, kelime listesi yok |
| Arapça | Yalnızca Laya | 3/6 | **Zayıf** |
| Hintçe, İtalyanca, Korece | Yalnızca Laya | 5/6 | Orta-iyi |
| Fransızca, İspanyolca, Portekizce, Rusça, Japonca, Çince | Yalnızca Laya | 6/6 | İyi (bu cümle setinde) |
| Listede olmayan diğer diller | Yalnızca Laya | Ölçülmedi | Test edilmedi |

### Dil sorunlarına karşı yapılanlar

- **Regex önce, Laya sonra:** Türkçe ve İngilizce'de tek bir argo kelime bile şarkıyı hemen engeller. Laya'nın zayıf olduğu yerde kelime listesi güvence sağlar.
- **Türkçe harf normalleşmesi:** `ç, ğ, ı, ö, ş, ü, â, î, û` düzleştirilir; `1→i`, `3→e`, `@→a`, `$→s` gibi rakam ve sembol kaçışları ve `siiiik` gibi uzatmalar yakalanır.
- **`piç` kelimesi:** Normalleşince `pic` olduğu için `picture` ve `pick` de engelleniyordu. Kalıp daraltıldı; `piç` ve Türkçe çekimleri yakalanmaya devam ediyor.
- **`sik` / `sık`:** Noktalı `i` ile yazılan küfür engellenir, `sık`/`sıkı` (sıkı, sıkıntı gibi masum kelimeler) engellenmez.
- **Kısa kelimeler:** `aq` gibi anahtar kelimeler tam kelime eşleşmesiyle çalışır, yani "Aquarius" engellenmez.
- **Laya hata verirse:** Zaman aşımı, 503 veya bozuk yanıtta regex sonucu geçerli kalır, filtre açık kalmaz.
- **Laya'nın kendi sınırlarına uyum:** En fazla 40 parça gönderilir (sunucu 64'ü aşan isteği reddediyor), uzun satırlar 800 karakterlik parçalara bölünür, bozuk Unicode temizlenir, aynı anda en fazla 2 istek gider.
- **Eşik denemesi:** `LAYA_CHUNK_THRESHOLD` 0,5 / 0,35 / 0,25 denendi. Düşük eşik argolu şarkıları yakalamaya yardım etmedi ama temiz Despacito'yu %45'e çıkardı, bu yüzden 0,5 kaldı.

## 6. Bilinen sınırlar

1. **Laya, regex'in yerini tutmuyor.** Gerçek argolu 6 şarkıdan yalnızca 3'ünde tek başına %50'yi aştı.
2. **Almanca, Arapça ve Türkçe'de Laya tek başına 3/6** yakaladı. Türkçe ve İngilizce dışındaki dillerde ek bir kelime listesi yok, bu yüzden Almanca ve Arapça'da kaçırılan cümlelerin ikinci bir güvencesi yok.
3. **Harfleri boşlukla ayırma** (`f u c k`) filtreyi atlatıyor. Kapsam dışı; kapatılırsa `o c`, `a q` gibi kısa kelimelerde yanlış pozitif riski var, bu yüzden ayrı bir karar.
4. **Hız:** Çoğu şarkıda 0,3 – 3 sn (20 çekirdekli CPU), en kötü yaklaşık 7 sn. Yavaş sunucuda `LAYA_TIMEOUT_MS` artırılmalı.
5. **Aşırı tekrarlı yapay metin** (aynı cümle binlerce kez) yanlışlıkla %75 argolu bulundu. Gerçek şarkı nakaratlarında görülmedi.
6. **Gerçek akışta uçtan uca kiosk denemesi yapılmadı** (Spotify oturumu ve veritabanı gerekir).
7. Laya canlıda ayrı bir Python servisi olarak (`laya-serve`, yaklaşık 650 MB model) çalıştırılmalı. `LAYA_URL` boşsa özellik kapalıdır.

## 7. Sonuç

- **Filtre mantığı çalışıyor ve testli.** Oran kuralı (%50+1), önbellek, hata durumunda regex'e dönüş ve yanlış pozitif düzeltmeleri doğrulandı.
- **Laya iyi bir ek katman, tek başına yeterli değil.** Temiz içeriği korumada çok iyi (0/52 yanlış alarm), argoyu yakalamada iyi ama eşit değil (cümle bazında 66/78, %85; gerçek şarkılarda 6'sının yarısı).
- **Dil kapsamı eşit değil.** Kelime listesi olan Türkçe ve İngilizce en güvenli (5/6 ve 6/6). Listesi olmayan Almanca ve Arapça'da (3/6) argolu şarkıların geçme ihtimali en yüksek. Fransızca, İspanyolca, Portekizce, Rusça, Japonca ve Çince bu cümle setinde 6/6 çıktı, ama örnek küçük ve cümleler açık küfür içeriyordu.

## 8. Önerilen sonraki adımlar

- Almanca ve Arapça için küçük bir anahtar kelime listesi eklemek (şu an 3/6).
- Türkçe listeye `göt` ailesini (ör. "götünü") eklemek; yanlış pozitif riski (`gotu`, `gotur` gibi masum kelimeler) önce test edilmeli.
- Daha büyük ve gerçek şarkı sözlerinden oluşan bir dil başına test seti hazırlamak (şu an 6+4 cümle).
- Boşlukla ayrılmış harf kaçışı için karar vermek (bkz. sınır 3).
