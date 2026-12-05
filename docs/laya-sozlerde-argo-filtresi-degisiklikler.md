# Şarkı sözlerinde Laya ile argo filtresi: neler değişti, sonuç ne oldu

Bu belge, jukebox'a eklenen "şarkı sözlerine bakıp argolu şarkıyı çalmama" özelliğinin özetidir. Önce istenen şey, sonra yapılan değişiklikler, en sonda da testlerin sonuçları yer alır.

> Durum: Değişiklikler çalışma klasöründe duruyor, **commit atılmadı**.

## 1. İstenen şey

Bir arkadaşın şu akışı istedi:

```
Şarkı seçilir
  → LRCLIB'den şarkı sözleri çekilir
  → Karar modeli (Hugging Face: convaiinnovations/laya, 0.4B parametre) sözlere bakar
  → Sözlerin %50+1'i argo ise şarkı açılmaz
```

## 2. Başlangıçta projede ne vardı?

Backend'de zaten şunlar vardı:

- LRCLIB'den söz çeken adaptör (`lrclib-lyrics.adapter.ts`).
- Regex ve kelime listesiyle çalışan bir argo filtresi (`profanity.ts`). **Tek bir argo kelime** bulursa şarkıyı engelliyordu.
- Spotify "explicit" bayrağı, kara liste ve başlıkta yasaklı kelime kontrolü (`content-filter.ts`).

Yani eksik olan parça: **modelle kontrol** ve **%50+1 kuralı**.

## 3. Laya modeli hakkında bulunanlar

- Laya, argo tespiti için hazır bir model değil. Genel amaçlı bir "karar modeli". Ona bir metin ve bir evet/hayır sorusu veriliyor ("Bu metin argo içeriyor mu?").
- Python paketi olarak çalışıyor (`pip install laya`). Backend Node olduğu için ayrı bir Python servisi (`laya-serve`) gerekiyor.
- Çok dilli sürümü yaklaşık 650 MB. Lisansı Apache-2.0.
- Türkçe desteği model sayfasında açıkça yazmıyordu, bu yüzden test edildi.

## 4. Yapılan değişiklikler

Aşağıdaki yollar `backend/` klasörüne göre.

### Değişen mevcut dosyalar

| Dosya | Ne değişti |
|---|---|
| `src/modules/catalog/moderation/content-filter.ts` | Regex şarkıyı engellemezse Laya sınıflandırıcısına sorulur. Laya "%50'den fazlası argo" derse şarkı engellenir. Laya kullanılamazsa regex sonucu geçerli kalır. Ayrıca kullanıcıya gösterilen ret mesajından eşleşen küfür kelimesi kaldırıldı (eskiden `... tespit edildi (whore)` yazıyordu, artık sadece `Şarkı sözlerinde uygunsuz/küfürlü içerik tespit edildi`). Yönetici panelindeki test aracı eşleşen kelimeyi göstermeye devam ediyor. |
| `src/modules/catalog/moderation/profanity.ts` | `pic` kalıbı daraltıldı (aşağıda 5. madde). |
| `src/modules/catalog/catalog.service.ts` | Sınıflandırıcı isteğe bağlı parametre olarak alınıp filtreye verildi. |
| `src/modules/catalog/catalog.module.ts` | `LAYA_URL` ayarlıysa sınıflandırıcı oluşturulur, değilse hiç oluşturulmaz. |
| `src/core/config/env.ts` | Yeni ayarlar eklendi ve doğrulanıyor. |
| `.env.example` | Yeni ayarlar örnek olarak eklendi. |

### Yeni dosyalar

| Dosya | Ne işe yarıyor |
|---|---|
| `src/modules/catalog/moderation/laya-classifier.ts` | Laya servisine konuşan istemci. Sözleri parçalara böler, temizler, puanlatır, sonucu önbelleğe alır. |
| `src/modules/catalog/moderation/laya-classifier.test.ts` | Sınıflandırıcı ve filtre entegrasyonu için testler. |
| `src/modules/catalog/moderation/profanity.test.ts` | Regex filtresi için testler (temiz ve argolu cümleler). |
| `laya-service/README.md` | Python servisini kurma, çalıştırma ve sınırlar. |
| `laya-service/requirements.txt` | `laya[serve]==0.5.12` |

### Yeni ortam ayarları

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| `LAYA_URL` | boş | Laya servisinin adresi. **Boşsa özellik kapalı.** |
| `LAYA_API_KEY` | boş | Servis anahtar istiyorsa gönderilir. |
| `LAYA_MODEL` | `multilingual` | Kullanılacak model sürümü. |
| `LAYA_TIMEOUT_MS` | `8000` | Bir kontrol için bekleme süresi. |
| `LAYA_CHUNK_THRESHOLD` | `0.5` | Bir parça, modelin argo olasılığı bu değer veya üstündeyse argolu sayılır. |
| `LAYA_BLOCK_RATIO` | `0.5` | Argolu parça oranı bunun **kesinlikle üstündeyse** şarkı engellenir ("%50+1"). |

## 5. Laya'dan bağımsız düzeltme: `pic` kalıbı

Test sırasında projede önceden var olan bir hata bulundu. `profanity.ts` içindeki `pic` kalıbı, Türkçe "piç" kelimesini yakalamak için yazılmıştı. Ama `ç` harfi normalleşince `c` olduğundan `picture`, `pick`, `pickup`, `pic` gibi yaygın İngilizce kelimeler de küfür sayılıyordu. Bu kelimeleri içeren her şarkı sebepsiz engelleniyordu.

Düzeltme dardır: Türkçe çekimler (`piçler`, `piçlik`, `piç kurusu`) ve `ç` ile yazılan `piç` yakalanmaya devam ediyor, `picture` ve `pick` artık engellenmiyor. Bu davranış Laya özelliğinden bağımsız olarak **eski filtreyi** değiştirir. Geri almak istersen yalnızca `profanity.ts` içindeki iki yeri eski haline getirmek yeterli.

## 6. Yeni akış (şimdi nasıl çalışıyor?)

1. Şarkı sıraya eklenirken LRCLIB'den sözler çekilir (eskisi gibi).
2. **Regex filtresi önce çalışır.** Argo kelime bulursa şarkı engellenir, Laya'ya sorulmaz.
3. Kelime bulunmazsa ve `LAYA_URL` ayarlıysa sözler 4 satırlık parçalara bölünüp Laya'ya sorulur.
4. Argolu parçaların oranı `LAYA_BLOCK_RATIO` değerinin **üstündeyse** şarkı engellenir. Tam %50 geçer.
5. Laya kapalıysa, zaman aşımına uğrarsa, reddederse veya bozuk yanıt verirse regex sonucu geçerli kalır. Yani filtre bu yüzden gevşemez.

Engellenen şarkı için mesaj örneği: "Şarkı sözlerinin %75'i yapay zekâ modeli tarafından uygunsuz bulundu (3/4 bölüm)".

## 7. Test sonuçları

Testler, değişiklikler tamamlandıktan sonra çalıştırıldı.

### Otomatik testler
- Tüm backend: **35 dosya, 272 test geçti.**
- `tsc --noEmit`: hatasız. `eslint .`: hatasız.

### Canlı testler (gerçek `laya-serve`, CPU)

| Test | Sonuç |
|---|---|
| 13 dilde 39 temiz cümle | **Hiçbiri yanlışlıkla işaretlenmedi** |
| 13 dilde 39 argolu cümle | 32'si yakalandı. Arapça ve Hintçe en zayıf. |
| 10 temiz gerçek şarkı (LRCLIB) | Hepsi çalındı. Laya'nın en yüksek oranı %30 (Despacito). |
| 6 argolu gerçek şarkı | 6'sı engellendi, ama 3'ünü yalnızca regex yakaladı. |
| 20 uç durum (boş, çok uzun, bozuk karakter, yanlış anahtar, servis kapalı...) | Hiçbirinde hata fırlatılmadı. |
| 24 eşzamanlı istek | Hepsi cevaplandı. Sonuçlar sıralı çalıştırmayla birebir aynı, yani yanıtlar karışmıyor. |
| Ortam ayarları (boş, geçerli, hatalı) | Beklendiği gibi kabul veya reddedildi. |

### Testlerde bulunan ve düzeltilen sorunlar
1. 120 parça gönderiliyordu ama sunucu en fazla 64 kabul ediyor, uzun şarkılarda Laya sessizce devre dışı kalıyordu. Artık en fazla 40 parça gönderiliyor.
2. Satır sonu olmayan çok uzun metin isteği reddettiriyordu. Artık 800 karakterlik parçalara bölünüyor.
3. Geçersiz Unicode karakterleri isteği bozuyordu. Artık temizleniyor.
4. 24 eşzamanlı istekten 9'u reddediliyordu. Artık aynı anda en fazla 2 istek gidiyor, kalanlar sıraya giriyor.
5. `pic` kalıbının yanlış pozitifleri (5. bölüme bakın).

### Denenip bırakılan karar
Parça eşiği (`LAYA_CHUNK_THRESHOLD`) 0,5, 0,35 ve 0,25 ile gerçek şarkılarda denendi. Düşük eşik argolu şarkıları engellemeye yardım etmedi, ama temiz Despacito'yu %45'e çıkardı. Bu yüzden **0,5 bırakıldı**.

## 8. Bilinen sınırlar ve dikkat edilecekler

- **Laya, regex'in yerini tutmuyor.** Gerçek şarkılarda argolu 6 şarkıdan yalnızca 3'ünde tek başına %50'yi aştı. Ek bir katman olarak işe yarıyor.
- **Türkçe ve İngilizce dışındaki dillerde** kelime listesi yok, orada tek kontrol Laya. Arapça ve Hintçede zayıf kaldı.
- **Bazı Türkçe şarkılar geçebilir.** Örnek: Ceza - Holocaust. Regex bulamadı, Laya %21 verdi. Şarkının gerçekten argolu olup olmadığı doğrulanmadı.
- **Hız:** Çoğu şarkıda 0,3 ile 3 saniye (20 çekirdekli CPU), en kötü durumda yaklaşık 7 saniye. Daha yavaş bir sunucuda `LAYA_TIMEOUT_MS` artırılmalı. Zaman aşımı yalnızca "regex tek başına karar verir" demek.
- **Aşırı tekrarlı yapay metin** (aynı cümlenin binlerce kez art arda yazılması) yanlışlıkla %75 argolu bulundu. "na na na" veya nakarat gibi gerçek şarkı tekrarlarında bu görülmedi.
- **Uçtan uca kiosk denemesi yapılmadı.** Spotify oturumu ve veritabanı olmadan filtre gerçek akışta denenmedi. Filtre, gerçek LRCLIB sözleriyle ve gerçek `laya-serve` ile denendi.
- Canlıya almak için Laya'nın ayrı bir Python servisi olarak çalıştırılması gerekir. Adımlar `backend/laya-service/README.md` içinde.

## 9. Özelliği açmak için

1. `backend/laya-service/README.md` içindeki adımlarla Python servisini başlat.
2. `backend/.env` dosyasına şunu ekle ve backend'i yeniden başlat:

```
LAYA_URL=http://127.0.0.1:8000
LAYA_API_KEY=<servis için belirlediğin anahtar>
```

Kapatmak için `LAYA_URL` değerini boş bırakmak yeterli.
