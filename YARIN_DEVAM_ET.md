# Yarın devam et

Tarih: 23.11.2026
Sürüm: Veresiye 1.1.9. Şema 4.

## Bu sürümde ne değişti

- Terminalde Ayarlar yalnız iki iş gösterir: kullanıcının kendi giriş şifresi ve kendi hatırlatmaları. Yedek, personel, bilgisayar ve ağ adresi terminale gitmez. Ana makina Ayarlar sayfası durur. Tüm hatırlatma yazışmaları ana makinanın İşlemler bölümündedir.
- Hatırlatma zamanı gelince ikaz penceresi, program küçültülmüş olsa da başka bir programın arkasında olsa da ekranın önüne gelir. Ana makina ve terminal aynıdır. Sessize alma yalnız sesi keser. Pencere Ertele veya Kapat ile kapanır.
- Lisans Yönetimi’nde, bilgisayara bağlı aktif lisans için Girişi sıfırla vardır. Yeni kullanıcı adı ve geçici şifre eczanedeki eski veritabanının ana makina hesabına uygulanır. Hasta ve veresiye kayıtları durur. Şifrenin kendisi bulutta saklanmaz. Personel hesapları bu yoldan değişmez.
- Eski bir lisans belgesi, program sürümü daha yeni değilse 1.1.9’da geçerlidir. Belgedeki sürüm programdan yeniyse kabul edilmez.

## Kurulum

`kurulum\cikti\Veresiye-1.1.9-Setup.exe` (24.760.460 bayt)

Kurulum bu oturumda çalıştırılmadı. Kurulu programın verisi `C:\ProgramData\Veresiye` altındadır. Geliştirme sunucusu 8733 portunda açılmadı.

## Giriş sıfırlamanın çalışması

Lisans programı `D:\Lisans-Yönetim` içindedir. Bu klasör Veresiye git deposunun dışındadır. Sıfırlama yolu worker’da `POST /v1/lisans/giris-sifirla` olarak durur. Canlı worker bu oturumda ayrıca yayımlanmadıysa eczanedeki program talimatı alamaz. Yayın, D1 bağı ve yayın sırrı düşürülmeden yapılmalıdır.

Deva Eczanesi ana makina kullanıcı adı kayıtta Deva’dır. Şifre hash’lidir, düz metin olarak yoktur.

## Test

`npm test` içinde hizmetin 8765 portunda yeniden başlaması atlandı. O portu Lisans Yönetimi kullanıyor. Diğer testler geçti.

## Yarın

1. Canlı worker’da giriş sıfırlama yolunu, mevcut bağları düşürmeden yayımla. Sonra bir lisansla dene.
2. Geliştirme sunucusunu 8733’te açma.
3. Kurulu `C:\ProgramData\Veresiye` verisine izinsiz yazma.
