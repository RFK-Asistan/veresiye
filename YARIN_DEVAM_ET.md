# Yarın devam et / *** tetikleyicisi

Tarih: 30.11.2026 17:19 (ev bilgisayarı)

Güncel durak: **30.11.2026 17:19**. Veresiye kaynağı **1.3.2** — kullanıcı onayıyla **en son stabil sürüm**. Terminal parmak taşıma düzeltmesi yerelde ve Cloudflare `veresiye-lisans-yeni` worker’da. Lisans programı 1.1.3’te duruyor. Eski eczane lisansları iptal edilmez. Dal `eczane-1.1.3`, kayıt `ebedd7b`, etiket `v1.3.2`, GitHub Release yayımlı.

## *** / «nerede kalmıştık» ne demek

Kullanıcı sohbette `***` veya «nerede kalmıştık» yazınca:

1. Harici diskteki resmi kökü bul (`Veresiye-GitHub`; harf E: veya D: — Seagate).
2. Bu dosyayı oku; **önce «30.11.2026 17:19» bölümünü** hatırlat. 30.11.2026 04:05 ve önceki notlar arşivdir.
3. Kaldığımız yeri ve sıradaki işi söyle; izinsiz git commit/push yapma.
4. Kurulu Veresiye’ye, `C:\ProgramData\Veresiye` verisine, üretim D1 lisanslarına izinsiz yazma.
5. Yeni Ed25519 mühür **üretme**. Eski imzalı lisansları silme veya iptal etme.

---

## 30.11.2026 17:19 — KALDIĞIMIZ YER (stabil 1.3.2)

Kullanıcı: 1.3.2 stabil çalışıyor; GitHub’a gönder, git kaydı ve notları işle, çökmeye karşı kaynak güvence altına alınsın.

### Yayın / paket

- Kaynak sürüm: `1.3.2` (`src/version.js`, `kurulum/veresiye.iss`).
- Git: dal `eczane-1.1.3`, commit `ebedd7b`, etiket `v1.3.2` → origin’e push edildi.
- GitHub Release (Latest): https://github.com/RFK-Asistan/veresiye/releases/tag/v1.3.2 — Setup + güncelleme zip + sha256.
- Yerel kurulum: `kurulum\cikti\Veresiye-1.3.2-Setup.exe` (59.195.950 bayt, 30.11.2026 14:51). `kurulum/cikti` gitignore’da.
- Test: 183 geçti, 1 atlandı, hata yok (yayın öncesi tekrar: 182 geçti, skip pattern ile hizmet testi atlandı).
- Cloudflare worker `veresiye-lisans-yeni` sürüm 12 (%100): terminal parmak izini yanlış addan doğru ada kota tüketmeden taşır. D1 + `YAYIN_SIRRI` korundu.

### Bu pakette biten (1.3.1 → 1.3.2 özeti)

- Ufuk girişi «bu bilgisayar zaten Ayla adına bağlı» hatası: kök neden Veresiye yerel `terminalParmaginiBagla` (parmak yanlış masaüstüne yazılmıştı; reddediyordu). Artık taşır.
- Bulut `terminalBagla`: aynı donanım / aynı ad güncellemesi kota tüketmez; yeni PC kotayı aşarsa «Terminal hakkı doldu».
- Yetkili (owner) terminal masaüstünden girince personel donanım bağı yazılmaz.
- Personel silme, terminal parmak WebView yolu, offline debounce, terminal günsonu pad gizleme (önceki 1.3.1 işleri) 1.3.2’de duruyor.

### Sıradaki söz

Stabil 1.3.2 kaynak + git kaydı. Yeni özellik tahminle eklenmez. Kullanıcı sıradaki işi söyleyince devam.

## 30.11.2026 04:05 — arşiv (1.3.0 notu)

Kullanıcı not alınmasını istedi. Birazdan devam edilecek. Yeni geliştirme başlatılmadı. Git commit ve push yok.

### Yayın

- GitHub’da tek sürüm: https://github.com/RFK-Asistan/veresiye/releases/tag/v1.3.0 (Latest, taslak değil).
- v1.2.9 GitHub’dan silindi. Yerel `kurulum\cikti\Veresiye-1.2.9-Setup.exe` duruyor. 1.2.8 ve 1.2.7 de duruyor.
- Yeni kurulum: `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.3.0-Setup.exe` (59.220.878 bayt).
- Yayın öncesi test: 180 geçti, 1 atlandı, hata yok.
- Dal `eczane-1.1.3`, `9393555`. Uzak dala push edilmedi. `master` açılmadı. `v1.3.0` etiketi varsayılan dalda; taşınmadı. Güncelleme programı git ağacını değil, sürüm dosyalarını indirir.
- Geliştirme sunucusu 8733 kapısından indirildi. Kurulu programın kendi sunucusu açılsın diye kapatıldı. Çökme değil.

### Bu oturumda sorulan

Kullanıcı kurulu 1.3.0’da «Kurulum nasıl açılsın?» ekranındaydı. Deneme Eczanesi adının dışındaki yedekler açılmıyor sandı. Dosyalar okundu; hasta adı, telefon ve TC yazılmadı. Program adı yüzünden yedek reddetmiyor.

- `Belgeler\Veresiye-Kaldirma-Yedekleri` içindeki `Veresiye_30.11.2026_03.35` ve `03.46` dosyaları boş kurulum kopyası. Kullanıcı ve kayıt yok. Seçilince aynı soru geri gelir.
- Demir Eczanesi kaldırma dosyalarında giriş hesabı var, hasta ve hareket yok. Hesap, Deneme yedeğindeki hesaptan farklı.
- Kayıt içeren tek kaldırma dosyası `veresiye-kaldirma-2026-11-28-210812--Deneme Eczanesi.db`: bir hasta kartı, dört hareket.
- `E:\Deneme Eczanesi_30.11.2026_02.38_veresiye yedek_elle.db` (122.880 bayt) sağlam, şema 4. Kullanıcı, firma adı, hasta ve hareket yok. Yalnız 6 hazır içerik kalıbı var. Dosyanın yazma zamanı 28.11.2026 20:26; adı 30.11.2026 02:38 diyor. Boş kurulum kopyası.
- Kullanıcıya bu dosyada program sorunu olmadığı söylendi. Boş dosya açılınca kurulum sorusu kalıyor.

03:46’da bir kaldırma daha olmuş: `son-kaldirma.txt` ve `Veresiye_30.11.2026_03.46` dosyası. Bu not yazılırken `C:\ProgramData\Veresiye` yoktu. Kurulu programa ve ProgramData’ya yazılmadı.

### Sıradaki söz

Kullanıcı birazdan devam edecek. Nereden devam edeceğini o söyleyecek. Tahminle özellik eklenmez. GitHub’a yeniden sürüm konmaz. Eski eczane lisansları iptal edilmez.

## 29.11.2026 03:05 — arşiv (o günkü yer)

Kullanıcı durdu. Birazdan devam edilecek. Git commit, push ve GitHub yok. Kullanıcı bunu açıkça yazdı.

Kullanıcı, lisans programı 1.1.3 kurulumunu kendisi kurup açtı. `yonetici` ile girmişti. Programlar sayfasında Veresiye duruyor: sürüm alanı 1.1.8, özellik sütunu boş. 03:05’te her iki programın da buraya kadar uyumlu çalıştığını bildirdi. Bu onay 1.1.2 / 1.2.7 onayının üstüne yazılır; o deneme de duruyor.

### Paketler

Eski dosyaların üzerine yazılmadı. Bu makinedeki kurulu Veresiye’ye ve `C:\ProgramData\Veresiye` verisine bu not için dokunulmadı.

- Veresiye `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.8-Setup.exe` (59.191.047 bayt, 29.11.2026 01:55). 1.2.7 duruyor (59.178.019 bayt, 28.11.2026 20:28).
- Lisans `D:\Lisans-Yönetim\kurulum\cikti\Dogan-Yazilim-Lisanslama-1.1.3-Setup.exe` (288.268.573 bayt, 29.11.2026 02:23). 1.1.0, 1.1.1 ve 1.1.2 duruyor.
- 1.1.3 dosyasının içinde 1.1.2 ile aynı D simgesi var. Klasör ilk derleme yarıda kaldığı için boş sayfa göstermişti. Simge için yeniden derlenmez.
- Yeni bulut `https://veresiye-lisans-yeni.dinleverahatla.workers.dev` sağlıkta: hazır, sistem yeni, kapı açık. Üretim `veresiye-lisans` ve `OZEL_TOHUM` duruyor. Yayın sırrı yerinde. Şifre, tohum ve TC sohbete yazılmaz.

### Bu pakette biten

- Parola yenileme, yönetici ekleme ve yönetici kaldırma yalnız `yonetici` hesabında. `yonetici` adı değişmez ve silinmez. Dogan yalnız kendi parolasını değiştirir.
- Yeni müşteri listesinde TC sütunu var.
- Özellik hakkı lisans oluşturulurken seçilir. Programlar → Düzenle → «Lisanslama özellikleri» virgüllü ad listesidir. Yeni lisans formunda her ad için Kapalı, Adet (1–100) veya Sınırsız çıkar. Kapalı lisansa yazılmaz. Sonradan hak değiştiren bir yol yok.
- Terminal: Veresiye programına `Terminal` yazılır, yeni lisansta Adet veya Sınırsız seçilir. Adet kadar terminal adı çıkar. Her terminal ilk kurulduğu bilgisayara bağlanır. İkinci bilgisayar «Bu lisansla daha önceden başka bir bilgisayarda terminal kurulumu aktive edilmiştir.» der. Hak yoksa «Bu lisansta terminal hakkı yok.» Sınırsızda «Bilgisayar ekle» durur.
- Veresiye yalnız `terminal` kodunu kilitler. Başka bir ad lisansa yazılır ve buluttan geri okunur; ilgili ekran kendiliğinden kapanmaz.
- Yeni lisansta 7 gün kuralı var. Aynı gün çevrimdışı uyarı 7’dir, sonraki gün 6’ya düşer. Yedi takvim günü dolunca «İnternet bağlantısı 7 gündür doğrulanamadı. Program erişimi askıya alındı.» İnternet dönünce sayaç 7 olur. İptal, askı ve bulunamayan numara beklemez. Saat geriye alınmışsa «Bilgisayar saati lisans kontrolünden geri. Kayıt doğrulanamadı.»
- Bir lisans bir ana makineye bağlanır. Cihaz alanı ek makine açmaz. Eski imzalı eczane lisansları bu üç kuralın dışındadır. İptal edilmezler.
- Şema 4. Terminal istemcisindeki sürüm yazısı `1.1.8` olarak kalır.

### Sıradaki söz

Kullanıcı, terminal dışında bir erişimi nasıl kısıtlayacağını sordu. Örnek verildi: özellik kutusuna `Terminal, Rapor`, lisansta Terminal Adet 1, Rapor Kapalı. Rapor ekranı Veresiye’de henüz bu hakka bakmıyor. Kullanıcı hangi ekranın kilitleneceğini söylemeden o kontrol yazılmaz. Tahminle özellik eklenmez. Canlı program kartına Terminal kendiliğinden yazılmaz.

Sonraki oturum bu cümleden devam eder. Git ve GitHub açılmaz.

29.11.2026 16:10 — Kullanıcı lisans programına dokunulmamasını istedi. Veresiye kaynağı 1.2.8’de kaldı; sürüm yükseltilmedi. Kurulum dosyasının üzerine yazılmadı.

Yedek açılışındaki firma adı ve TC eşleşmesi kalktı. Kurulumda «Dosya seç» ve Ayarlar’daki geri yükleme, yedeğin kime ait olduğunu sormaz. Ayarlardaki yetkili şifresi durur. Eski yedek adları açılır.

Yeni yedek adı: `Firma_29.11.2026_15.49_veresiye yedek_elle.db`. Yol son eki `elle`, `günlük`, `kaldırma`, `güncelleme` veya `geri yükleme` olur. Aynı dakikada ikincisi `_02` ile biter. Firma adı yoksa ad `Veresiye` ile başlar. Ayarlar listesinde dosya adı görünür.

## 28.11.2026 gece — arşiv (o geceki yer)

Ev bilgisayarı. Kaynak yazıldı ve ayrı Worker ayağa kalktı. Eski üretim Worker’a mühür konmadı. Git yapılmadı.

### Karar

Yeni lisans yolu mühürsüz olur. Lisans programı Windows hesabına mühür koymaz. İmza anahtarı ve anahtar parmak izi yeni lisansta olmaz. Oluşturma, değiştirme, iptal ve liste Cloudflare Worker üzerindedir. Her bilgisayar aynı tek yayın sırrıyla yazar.

Eski eczaneler kesilmez. Aynı lisans numaraları kalır. Buluttaki eski imzalı belge silinmez ve iptal edilmez. Eski Veresiye bu belgeyi okumaya devam eder. Yeni Veresiye aynı numarayı Cloudflare kaydından da kabul eder. Müşteri defteri lisansın içinde değildir. `veresiye.db` yerinde kalır. Yerinde güncelleme veri klasörünü değiştirmez. GitHub’a sürüm koymak lisansı iptal etmez.

28.11 öğleden sonra plan netleşti ve kaynak uygulandı. Eski numaralar şimdi eşlenmedi. Doğan ve Ayhan eski imzalı lisansla çalışmaya devam eder. Yeni numaralar, bulut denemesi sağlıklı olduktan sonra ayrıca verilir. Bugün o deneme geçti.

### Bu gecede yapılan

- Ev hesabı (`eczyu`) mevcut üretim mühürünü açıyor. Parmak izi `630a1a84…` ile eşleşti. Tohum yazılmadı.
- Unutulan 23.11 kağıt şifresinin yerine yeni kağıt şifreli `.lyky` alındı. Şifre sohbete yazılmaz. İki kopya, 475 bayt, 27.11.2026 22:35:22:
  - `D:\Doğan Yazılım Lisanslama\Muhur\lisans-muhur-20261127-223522.lyky`
  - `D:\Lisans-Muhur-Yedegi\lisans-muhur-20261127-223522.lyky`
- Yeni dosyada mühür ve yayın sırrı var. Lisans listesi yok. Liste `D:\Doğan Yazılım Lisanslama\Veri\lisans.db` içinde (172.032 bayt, 27.11.2026 02:49).
- Eski yedekler duruyor: `lisans-muhur-20261123-220215.lyky` (her iki klasörde, 27.050 bayt). Silinmedi.

### Neden tek başına Worker’a mühür koymak yetmiyor

Kaynakta `POST /v1/lisans/imzala-yayin` yazılı. Canlıda `OZEL_TOHUM` yok. İmza buluta geçse bile lisans programı senkron ve belge doğrulamada `acik_ham()` ile bu Windows mühürünü açıyor. Yeni kurulum özel mühürü yazmıyor. Bu yüzden başka bilgisayar eski listeyi indiremiyor. Kullanıcının seçtiği yol bu bağı kaldırmak: yeni lisanslar mühürsüz, Cloudflare kaydı. Eski imzalı belgeler yerinde kalır.

### 28.11 öğleden sonra — uygulanan

- Ayrı D1 `veresiye-lisans-yeni-db` (`d7723bc3-6325-4b80-8e04-9a1f62b98cf5`). Ayrı script `veresiye-lisans-yeni`. Adres `https://veresiye-lisans-yeni.dinleverahatla.workers.dev`. Sağlık: `{"durum":"hazir","sistem":"yeni","kapi":true}`.
- Kağıt şifresi her açılışta sorulur. Cloudflare’de yalnız PBKDF2 doğrulayıcı var. Doğru şifre 12 saatlik oturum verir. Şifre ve yayın sırrı sohbete yazılmaz. Yanlış şifre 401 döner. Eski `veresiye-lisans` ve `OZEL_TOHUM` duruyor.
- Yazma sırrı yalnız bu yeni scripte kondu. Eski `veresiye-lisans` scriptine ve `OZEL_TOHUM` yoluna dokunulmadı. İki script de duruyor.
- Deneme kaydı `J8Y9-9XNA-GRGK-LVAD` (Deneme Eczanesi) açıldı. Herkese açık okumada TC yok. Doğru TC kabul, yanlış TC red. Kayıt ardından `iptal`. YRHZ iptal edilmedi.
- Veresiye kaynağı: `yeni-kayit.json` yoksa eski imzalı belge yolu aynı. Ana makina Ayarlar’da Lisans Bilgileri ve TC kutusu var. Yedek kimliği TC varsa TC ile, yoksa firma adıyla.
- Lisans programında «Yeni lisans» ekranı bu Worker’a yazar.
- Kurulum paketleri (28.11.2026 öğleden sonra), eski dosyaların üzerine yazılmadı:
  - `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.5-Setup.exe` (59.170.830 bayt) duruyor.
  - `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.6-Setup.exe` (28.11.2026 18:25, 59.170.397 bayt). İlk Aktive Et yeni buluttaki numarayı firma ve TC tutunca kabul eder. Eski imzalı numara aynı kapıdan sürer.
  - `D:\Lisans-Yönetim\kurulum\cikti\Dogan-Yazilim-Lisanslama-1.1.1-Setup.exe` (28.11.2026 17:23, 288.310.395 bayt; yeni yuvarlak simge ve kağıt şifresi kapısı. 16:21 dosyasının üzerine yazıldı. 1.1.0 duruyor.)
- GitHub yapılmadı.

### 28.11 gece — müşteri kartı

Yeni Worker’a iletişim, TC bağı, askıya alma ve geçici giriş eklendi. Eski `veresiye-lisans` ve eski eczane lisansına dokunulmadı. Herkese açık okuma TC ve iletişim vermez. Sağlık hâlâ `kapi: true`.

Lisans 1.1.2: satırda kopyala; satıra tıklayınca kart (askıya al, aktifleştir, iptal, süre, TC, geçici giriş). Solda «Yeni müşteriler». Buluta ulaşılamazsa «Lisans bulutuna ulaşılamadı.» Oturum düşünce kağıt şifresi yeniden sorulur.

Veresiye 1.2.7: kurulumda adres. Aktivasyon tutunca e-posta, telefon ve adres buluta gider. Yanlış TC sonradan düzeltilirse açılışta ulaşılabilen yedekler yeni TC’ye çekilir; eski TC saklanır. Ayarlar’da «Kalıcı giriş».

Kurulumlar, eskilerin üzerine yazılmadı:

- `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.7-Setup.exe` (28.11.2026 20:28, 59.178.019 bayt). 1.2.6 duruyor.
- `D:\Lisans-Yönetim\kurulum\cikti\Dogan-Yazilim-Lisanslama-1.1.2-Setup.exe` (28.11.2026 20:45, 288.215.978 bayt). 1.1.1 ve 1.1.0 duruyor.

Bu makineye kurulmadı. Diğer bilgisayarda ikisi de yerinde kurulur. Firma adı ve TC lisans kaydıyla aynı olmalı.

### 28.11.2026 22:09 — kullanıcı onayı

Kullanıcı lisanslama programı ile Veresiye’nin tam uyum içinde çalıştığını bildirdi. 1.1.2 ve 1.2.7 denemesi geçmiş sayılır. Eski imzalı lisanslar duruyor. GitHub bu onayla yapılmadı.

Şimdi lisans programındaki detaylara devam edilir. Lisans kurulum paketi, bu detaylar bitince alınır. Veresiye kaynağına bu arada başlanmaz.

### Sıradaki iş (ayrıca onay)

Veresiye düzeltmeleri, lisans detayları bittikten sonra. Yeni Veresiye sürümü ve kurulum paketi, aşağıdaki liste bitince alınır. Kurulu 1.2.7’nin üzerine yazılmaz.

1. 7 gün kuralı. Yeni lisansta ana makina 7 günde bir buluta ulaşamazsa yeni kayıt durur ve lisans kapısına düşer. İnternet yokken kalan gün kullanıcıya yazılır: «7 gün içinde internet bağlantınızı yapmanız gerekiyor, aksi takdirde program erişiminiz askıya alınacaktır.» Sayı her gün düşer. Bağlantı tutunca sayaç 7’ye döner. Eski imzalı eczane lisanslarına uygulanmaz.
2. Bir lisans, bir makine. Kullanıcı 29.11.2026’da bunu yeni Veresiye sürümünün değişiklik listesine yazdırdı; atlanmaz. Kaynak aynı gece yazıldı ve yeni lisans bulutuna kondu. Kurulu 1.2.7 bunu uygulamaz. Bir sonraki Veresiye paketi bunu içermeden alınmaz. İlk doğrulayan bilgisayar bağlanır. İkinci bilgisayar «Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.» der ve program açılmaz. Aynı bilgisayara yeniden kurmak çalışır. Eski imzalı eczane lisanslarına yeni bir bağ eklenmez.
3. Kullanıcının daha sonra sıralayacağı diğer Veresiye düzeltmeleri.

Ayrıca, bu listenin dışında:

- Eski eczaneler için yeni numaralar. Ana makinada Lisans Bilgileri’nden kaydedilince eski numara ancak o zaman boşa düşer.
- Eski sistemi silmek en son. Test kayıtları, iki gerçek eczane yeni numaraya geçmeden silinmez.
- GitHub, ayrı onayla.

28.11.2026 22:30 — Lisanslar ve Yeni lisans listelerinin en sağına Sil sütunu eklendi. İlk işaret iptal eder ve kaydı listede bırakır. Veresiye kapandıktan sonra aynı kutu kaydı listeden ve buluttan siler. Yayın sırrı yerinde. Kurulum paketi alınmadı; deneme `main.py` ile.

28.11.2026 22:34 — Listeden silinmiş olan deneme kaydı buluta iptal olarak geri yazıldı. Veresiye açıkken bir sonraki yoklamada kapanır.

28.11.2026 23:19 — İptal eski kayıtlar `3TWH-3PDF-R4FG-U5BV`, `52L9-VVZR-5GM4-MFC4`, `LK7A-KKQY-GJG2-DDJV` ve `6HXR-C5QR-AN4C-2EMQ` yerel listeden ve üretim bulutundan silindi. Ekran yenilenmediği için «Lisans bulunamadı» göründü.

28.11.2026 23:35 — İki deneme kaydı iptal olarak duruyor, henüz silinmedi. Eski eczane lisansları aktif. Buluta mühür konmadı.

28.11.2026 23:43 — Bulutun kabul etmediği eski bir deneme numarası vardı; bulutta satırı yoktu. Yerel listeden silindi. Aktif eczane lisansı duruyor.

29.11.2026 00:40 — Yeni müşteri kartının altında Kaydet var. Müşteri satırında Sil kutusu müşteriyi ve lisanslarını buluttan ve listeden kaldırır. Ayarlarda kullanıcı adı, parola ve ikinci yönetici var. İşlem geçmişi yöneticinin adını gösterir. Ayarlar sayfası mühür açılamazsa artık çökmez.

29.11.2026 01:55 — Parola yenileme ve yönetici kaldırma yalnız `yonetici` hesabında. Sonradan eklenen yönetici yeni hesap açamaz; yalnız kendi parolasını değiştirir. Yeni müşteri listesinde TC sütunu var.

Aynı gece yeni lisans özellikleri ve Veresiye 1.2.8 yazıldı. Özellik hakkı kapalı, adet veya sınırsız olabilir. Terminal adedi kadar bilgisayar tanımlanır; her terminal ilk kurulduğu bilgisayara bağlanır. İkinci bilgisayar «Bu lisansla daha önceden başka bir bilgisayarda terminal kurulumu aktive edilmiştir.» der. Yeni lisansta 7 gün kuralı ve tek ana makine bağı bu pakette. Eski imzalı eczane lisanslarına uygulanmaz. Kurulu 1.2.7 duruyor. Paket `D:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.8-Setup.exe` (59.191.047 bayt, 29.11.2026 01:55). Lisans programı 1.1.3: `D:\Lisans-Yönetim\kurulum\cikti\Dogan-Yazilim-Lisanslama-1.1.3-Setup.exe` (288.268.573 bayt, 29.11.2026 02:23). 1.1.0, 1.1.1 ve 1.1.2 duruyor. Yeni lisans bulutu güncellendi; yayın sırrı yerinde. Kurulumlar bu makineye kurulmadı. Özellik hakkı lisans oluşturulurken seçilir; sonradan düzenleme yolu yok.

29.11.2026 00:16 — Yeni lisansta bir numara ilk doğrulayan bilgisayara bağlanır. İkinci bilgisayar «Bu lisans başka bir bilgisayara bağlı» der. Cihaz sayısı artık ek makine açmaz. Yeni lisans formundaki serbest cihaz alanı kalktı; listede Cihaz sütunu Bağlı veya Boş gösterir. Kurulu Veresiye 1.2.7 bunu henüz uygulamaz; kaynak yazıldı, paket alınmadı. Eski imzalı eczane lisansları aynı.

### Yapılmayacaklar

- Git commit, push, GitHub release.
- Yeni Ed25519 mühür. `OZEL_TOHUM` canlıya izinsiz konmaz.
- Eski `.lyky` silinmez. Yeni dosya şifresiz yapılmaz.
- D1 belgelerini silmek, iptal etmek, toplu yeniden imzalamak.
- Kurulu Veresiye ve `C:\ProgramData\Veresiye` verisine dokunmak.
- Kağıt şifresini, tohumu veya yayın sırrını sohbete yazmak.

---

## 27.11.2026 öğleden sonra — önceki yer (eczane; tarihçe)

### Amaç (onaylı plan)

Lisans **üçgeni**: Lisans programı defter/UI · Cloudflare Worker **tek mühürleyici + saklama** · Veresiye yalnız `oku`.  
Aynı üretim parmak izi korunacak: `630a1a84b083c5499b1fcd876b2de841fb543e8b32cc341e64e01a2d9c294c7d`.  
Mevcut bulut lisansları silinmeyecek / yeniden imzalanmayacak.

### Bu oturumda yapılanlar (kod hazır; canlı mühür taşıması yarım)

**Cloudflare / Veresiye**

- Canlı Worker’da `/v1/lisans/belgeler` vardı; D1 + `YAYIN_SIRRI` duruyor; Eski eczane lisansı aktif doğrulandı.
- Kaynak Worker’a `POST /v1/lisans/imzala-yayin` eklendi ([`lisans-bulut/worker.js`](lisans-bulut/worker.js)): `OZEL_TOHUM` (base64 32 bayt) ile Ed25519 imza + D1 kayıt. **Canlıya bu sürüm + `OZEL_TOHUM` secret henüz yüklenmedi** (tohum çıkarılamadı).
- Veresiye varsayılan `oku` = üretim Worker. Setup (sürüm artmadan):  
  `E:\Veresiye-GitHub\kurulum\cikti\Veresiye-1.2.4-Setup.exe` (~59.140.468 bayt, 27.11.2026 12:54).

**Lisans programı** (`E:\Lisans-Yönetim`)

- Yerel `imzala` üretim yolundan çıkarıldı → `yayin.imzala_yayin` (bulut).
- `sirri_yaz` / `yayin_sirrini_kur` (özel anahtarsız, yalnız yayın sırrı).
- Desktop: açılışta yayın sırrı yoksa kağıt + `.lyky` ile kur; `_klasoru_sikilastir` tek kullanıcı kilidini gevşetti (Authenticated Users).
- Setup (sürüm artmadan):  
  `E:\Lisans-Yönetim\kurulum\cikti\Dogan-Yazilim-Lisanslama-1.1.0-Setup.exe` (~183.808.040 bayt, 27.11.2026 13:19).  
  Eski: `…-Setup-onceki-130952.exe`.
- Test: `tests/test_uygulama.py` 15 geçti (imzala_yayin sahte yerel imza).
- Araç: `E:\Lisans-Yönetim\araclar\bulut_muhur_yukle.py` (lyky → base64 tohum; şifre sohbete yazılmaz).

**Harici disk**

- Canlı defter: `E:\Doğan Yazılım Lisanslama\Veri\lisans.db` (bütünlük ok).
- Mühür yedek: `E:\Doğan Yazılım Lisanslama\Muhur\lisans-muhur-20261123-220215.lyky` (+ aynı dosya `E:\Lisans-Muhur-Yedegi\`).
- `OKU.txt`: şifre diskte yok; kağıtta.
- `Veri`/`Muhur` ACL bu PC’de `ANABILGISAYAR` için açıldı; Authenticated Users M eklendi.

### Engel — neden buluta mühür yüklenemedi

1. Yönetici **giriş parolası** `.lyky` dosyasını açmıyor (`Şifre doğru değil`). Programda kağıt şifresini sonradan değiştiren özellik yok; `.lyky` **23.11.2026 22:02** anındaki şifreyle kilitli.
2. Diskteki `Muhur\anahtar\ozel.dpapi` bu Windows oturumunda (`ANABILGISAYAR`) açılamıyor — başka hesaba DPAPI ile sarılmış.
3. `C:\Users\eczyu` yalnızca **artık profil klasörü**; giriş yapılacak `eczyu` hesabı yok (yanlış yönlendirme düzeltildi).
4. Harici diskte düz metin kağıt şifresi / tohum **yok** (tasarım gereği).

### Ev laptopunda sıradaki iş (öncelik sırası)

1. Seagate’i tak; kökler: `…\Veresiye-GitHub`, `…\Lisans-Yönetim`, `…\Doğan Yazılım Lisanslama`.
2. **Aynı üretim tohumunu kurtar** (birinden biri yeter):
   - Ev laptopundaki Windows oturumu `ozel.dpapi` / eski Lisans kurulumunu açabiliyorsa → tohumu çıkar, parmak `630a1a84…` doğrula; **veya**
   - 23.11 kağıt mühür şifresiyle `.lyky` aç (`bulut_muhur_yukle.py`).
3. Cloudflare Worker secret: `OZEL_TOHUM` = tohum base64; ardından güncel `lisans-bulut/worker.js` canlıya (D1 + `YAYIN_SIRRI` + `OZEL_TOHUM` korunarak). Eski eczane lisansının okuması ile doğrula.
4. Lisans’tan deneme imza (`imzala-yayin`); Veresiye ile oku.
5. İstenirse Lisans setup’ı yeniden paketle (sürüm **1.1.0** kalsın). Git commit/push **yalnızca açık onayla**.

### Yapılmayacaklar (bu ara)

- Git commit / push / GitHub release.
- Yeni Ed25519 mühür üretmek.
- D1’deki mevcut belgeleri silmek / toplu yeniden imzalamak.
- Kurulu eczane Veresiye verisine izinsiz müdahale.

### Kısa durum cümlesi (hatırlatma)

«Kod ve setup’lar hazır; bulut imza ucu yazıldı; **OZEL_TOHUM canlıya gitmedi** çünkü ev/eczane PC’de aynı üretim anahtarı açılamadı. Ev laptopunda DPAPI veya 23.11 kağıt şifresiyle tohumu çıkarıp CF’ye koyunca devam.»

---

## 27.11.2026 sabah notu (eski — arşiv özeti)

Bu bölüm tarihçe. Git’e / GitHub’a gönderilmedi.

Amaç: merkezi Bulut lisans (Worker + D1).

O dönemdeki paketler ve eczane kurulum notları aşağıda «Durum özeti / Sıradaki iş» bölümlerinde duruyor. **Güncel kaldığımız yer en üstteki «28.11.2026 gece» bölümüdür.** Öğleden sonra notu tarihçedir.

Resmi kök: harici Seagate `...\Veresiye-GitHub`  
Lisans kaynak: `...\Lisans-Yönetim`  
Canlı defter: `...\Doğan Yazılım Lisanslama`  
AGENTS.md `D:\…` diyebilir; harf değişebilir — klasör adı esas.

## Durum özeti

- Eczanede lisans açıldı. Program çalışıyor. Belge aktif ve süreli. Eczane bilgisayarına bağlandı. Bu laptoptan parmak iziyle yoklama yapma.
- Açılışı sağlayan kurulum, görünür Edge ile buluttan okuyor. O dosya silinmedi: `kurulum\cikti\Veresiye-1.2.4-Setup-edge-acilis.exe` (59.165.004 bayt, 15:15).
- Ayarlardan eski yedek geri yüklenirken “Bu yedek bu firmanın kaydı değil” uyarısı çıktı. Eski yedekte firma adı yok; yeni kurulumda ad yazılı olduğu için program yedeği durduruyordu.
- Düzeltme aynı sürüm numarasıyla paketlendi. Eczaneye kurulacak dosya: `kurulum\cikti\Veresiye-1.2.4-Setup.exe` (59.161.379 bayt, 23.11.2026 15:24:25). Bu dosya henüz eczaneye kurulmadı.
- GitHub’daki son yayın hâlâ **v1.2.1**. 1.2.2, 1.2.3 ve 1.2.4 yayınlanmadı. Eczane bu düzeltmeyi GitHub’dan indirmez.
- Eczane verisi bu laptoptan geri yüklenmedi.

## Sıradaki iş

1. Diğer bilgisayarda lisans programını yeniden kur. Dosya diskte: `D:\Doğan Yazılım Lisanslama\Kurulum\Dogan-Yazilim-Lisanslama-1.1.0-Setup.exe` (183.730.228 bayt, 24.11.2026 00:17:20). Daha erken kopyalanmış kurulumu çalıştırma. Disk takılı olsun. Açılışta kağıt şifresi bir kez sorulur. Şifre bu bilgisayarın sohbetine yazılmaz.
2. Eczanede `Veresiye-1.2.4-Setup.exe` (15:24) dosyasını mevcut kurulumun üzerine kur. Kaldırma yapma. Lisans açık kalır.
3. Ayarlar’dan eski yedeği seç. Firma adı yoksa **Yedekteki firma adı** alanını boş bırak, yetkili şifresini yaz.
4. Uyarı yedekteki adı gösterirse o adı birebir yaz.
5. Öncelikli yedek: `C:\Users\ANABILGISAYAR\Documents\Veresiye-Kaldirma-Yedekleri\veresiye-kaldirma-2026-11-23-120219.db`
6. Commit ve GitHub yayını ayrıca onay bekliyor. Yeni numara üretme.

## Kritik kural — lisans nereden üretilir

- **Lisans numarası üretme / imzalama / buluta gönderme → EV LAPTOPU** (asıl Lisans Yönetimi + doğru imza anahtarı).
- **Numarayı Veresiye’ye yazma → ECZANE PC**.
- Eczane PC’deki `C:\Program Files\DoganEczanesiLisans` farklı açık anahtar taşıyor; oradan üretilen numara Veresiye’de **doğrulanmaz**. Kullanma.
- Bu laptoptan gerçek numarayı 64 haneli parmak iziyle sorgulama. Eczane bağlaması bozulur.

Veresiye beklenen açık anahtar parmak izi: `630a1a84b083c5499b1fcd876b2de841fb543e8b32cc341e64e01a2d9c294c7d`

## Yedekler (eczane PC — veri kaybolmadı)

Kaldırma yedeği (öncelikli):

`C:\Users\ANABILGISAYAR\Documents\Veresiye-Kaldirma-Yedekleri\veresiye-kaldirma-2026-11-23-120219.db`

Diğer kopyalar:

`C:\Users\ANABILGISAYAR\Documents\Veresiye-Yedekler\Gunluk\`  
`C:\Users\ANABILGISAYAR\Documents\Veresiye-Yedekler\Guncelleme\`  

## Kurulum ürünleri

- Eczaneye gidecek dosya: `kurulum\cikti\Veresiye-1.2.4-Setup.exe` (59.161.379 bayt, 15:24)
- Lisansı açan önceki dosya: `kurulum\cikti\Veresiye-1.2.4-Setup-edge-acilis.exe` (59.165.004 bayt)
- Ara denemeler duruyor: `Veresiye-1.2.4-Setup-get-curl.exe`, `Veresiye-1.2.4-Setup-pencere-post.exe`, 1.2.3, 1.2.2, 1.2.1, 1.2.0

## Git

- Dal: `eczane-1.1.3` (origin ile aynı, son gönderilen commit `579a05f` — Veresiye 1.2.1)
- 1.2.2 sonrası değişiklikler commit edilmedi. Değişen dosyalar: `YARIN_DEVAM_ET.md`, `kurulum\veresiye.iss`, `lisans-bulut\worker.js`, `masaustu\VeresiyeMasaustu.cs`, `public\app.js`, `src\backup.js`, `src\lisans.js`, `src\server.js`, `src\version.js`, `test\geri-yukle.test.js`, `test\guncelleme-otomatik.test.js`, `test\isletme.test.js`, `test\kisayol.test.js`, `test\kurulum.test.js`, `test\lisans.test.js`, `test\program.test.js`, `test\terminal.test.js`
- `master` ve eski sürüm etiketleri duruyor.

## Lisans programı — 24.11.2026 gece

Program adı: Doğan Yazılım Lisanslama. Kaynak `D:\Lisans-Yönetim`. Canlı defter, yedek, mühür ve kurulum `D:\Doğan Yazılım Lisanslama` içinde. Eski `D:\Lisans-Yönetim` ve `D:\Lisans-Muhur-Yedegi` silinmedi. Bu laptop yedeği lisans kaynağını kapsamaz; o klasörler harici diskte durur.

- Bu bilgisayarda günlük açılış diskteki mühürü kullanır. Başka bilgisayar o dosyayı açamaz. Kağıt şifresi doğru olsa bile 23:28 kurulum «farklı bir mühür» deyip kapanıyordu. 00:17 kurulumu şifreyi doğrular, kilidi o bilgisayarın kullanıcı klasörüne yazar, diskteki mühür dosyasının üzerine yazmaz.
- Diskteki `Muhur\anahtar\ozel.dpapi` duruyor: 322 bayt, 20.11.2026 00:51:11. `Veri\lisans.db` 167.936 bayt. Yeni mühür üretilmedi. Eski lisanslar yeniden imzalanmadı.
- Bu laptopta `C:\Program Files\DoganEczanesiLisans` üzerine kurulum yapılmadı. Yeni kurulum ayrı kimlik taşır: `C:\Program Files\DoganYazilimLisanslama`.
- Açık eski lisans penceresi kapanmadan yenisi başlarsa eski sunucuya bağlanır. Önce o pencere kapatılır. Bu bilgisayarda kurulum yapmadan açılış: `D:\Doğan Yazılım Lisanslama\Baslat.bat`.
- Kenar çubuğundaki Çıkış yalnızca oturumu kapatır. X, yedeği diske yazıp sonra kapatır. Yedek yazılamazsa pencere açık kalır.
- Lisans testleri, 24.11.2026 00:22: 29 geçti, 1 Starlette uyarısı, 0 hata. Denemeler geçici mühürle yapıldı.

## Son test

23.11.2026 16:12 mola: Veresiye 143 test, 142 geçti, 1 bilinen EXA atlandı, 0 hata. Bu mola öncesi Veresiye kaynak ağacı o yedekle aynıydı; Veresiye testleri yeniden çalıştırılmadı. Lisans testleri yukarıda.
