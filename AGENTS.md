# Veresiye çalışma kuralları

Resmi proje kökü `D:\Veresiye-GitHub` klasörüdür. Bu klasörün dışındaki eski Veresiye çalışma alanları ve Cursor Projects kartları arşivdir.

## Kurallar

1. Resmi proje kökü `D:\Veresiye-GitHub`dır.
2. Proje harici Seagate disk üzerinde çalışır.
3. Harici disk bağlantısı veya erişimi kaybolursa dosya yazma ve geliştirme işlemleri durur.
4. Projeyi masaüstüne, başka bir klasöre veya ikinci bir çalışma köküne kopyalama.
5. Eski Cursor Projects kartları ve eski sohbetler arşiv olarak korunur. Bunlara müdahale edilmez.
6. Kurulu Veresiye 1.1.8 programına, gerçek kullanıcı verilerine ve üretim veritabanlarına izinsiz müdahale edilmez.
7. Veritabanı, yedekler, lisans sistemi ve kurtarma dosyaları üzerinde işlem yapılmadan önce açık onay alınır.
8. Dosya silme, taşıma, yeniden adlandırma, toplu değiştirme ve riskli temizlik işlemlerinden önce kullanıcıya bilgi verilir.
9. Git commit, push, branch değiştirme, reset, rebase veya geçmişi değiştiren işlemler kullanıcı onayı olmadan yapılmaz.
10. Kullanıcı onayı olmadan mevcut çalışan sistemin mimarisi değiştirilmez.
11. Yeni özellik geliştirmeden önce mevcut mimari ve ilgili dosyalar incelenir. Değişiklikler mümkün olduğunca sınırlı tutulur.
12. Lisans sisteminin incelenmesi ilk aşamada yalnızca okuma ve analiz amaçlıdır. Mevcut lisans mekanizması değiştirilmez.
13. Eksik bilgi varsa tahmin ederek riskli işlem yapılmaz; önce kullanıcıya sorulur.
14. Her çalışma sonunda değiştirilen dosyalar, yapılan işlemler, test sonuçları ve kalan riskler açıkça raporlanır.

## Oturum sonlandırma ve yedekleme protokolü

Kullanıcı şu ifadelerden birini kullandığında bu bir oturum sonlandırma talebidir: «Bugünlük Mola», «Bugünlük ara veriyoruz», «Bugünlük çalışmayı bitirelim», «Bugünlük burada duralım», «Çalışmayı sonlandıralım», «Mola verelim».

Bu talepte yeni geliştirmeye başlanmaz. Aşağıdaki sıra uygulanır.

### A. Çalışmayı güvenli duruma getir

- Devam eden işlemler kontrol edilir.
- Yarım kalmış veya riskli bir işlem varsa güvenli şekilde durdurulur.
- Son yapılan değişiklikler kontrol edilir.
- Kaynak proje ve mevcut kullanıcı verileri korunur.

### B. Test ve kontrol

- Yapılan değişikliklerle ilgili uygun testler çalıştırılır.
- Test sonuçları kontrol edilir.
- Test başarısızsa bu gizlenmez. Başarısız sonuçla birlikte yedek yine oluşturulur.
- Test başarısızlığı nedeniyle kaynak dosyalar otomatik geri alınmaz.

### C. Laptop güvenlik yedeği

Yedek konumu `C:\Veresiye-Güvenlik-Yedeği` altındadır. Bu kopya çalışma alanı değildir ve ikinci proje kökü sayılmaz.

Her mola sırasında:

- Kaynak `D:\Veresiye-GitHub` üzerinden yedek alınır.
- Tarih ve saat içeren ayrı bir klasör oluşturulur.
- Önceki yedekler korunur.
- Var olan yedeklerin üzerine kontrolsüz yazılmaz.
- Kaynakta silinen dosyalar eski yedeklerden otomatik silinmez.
- Git geçmişi ve `.git` klasörü yedek kapsamındadır.
- Proje devamlılık dosyaları dahildir.
- Kaynak dosyalar yedekleme sırasında değiştirilmez.
- Yedek klasörü çalışma alanı olarak açılmaz.

### D. Yedek doğrulama

Yedek bitince dosya sayısı ve toplam boyut karşılaştırılır. Mümkünse SHA-256 doğrulaması yapılır. Eksik veya kopyalanamayan dosyalar bildirilir. Doğrulanamayan yedek başarılı gösterilmez.

### E. Oturum raporu

Her mola sonunda şunlar raporlanır:

1. Bugün yapılan çalışmaların özeti
2. Değiştirilen ve oluşturulan dosyalar
3. Test sonuçları
4. Testlerde oluşan hatalar
5. Yedek oluşturulma tarihi ve saati
6. Yedek klasörünün tam yolu
7. Yedek dosya sayısı ve toplam boyutu
8. Yedek doğrulama sonucu
9. Eksik dosyalar veya riskler
10. Bir sonraki oturumda nereden devam edileceği

### Güvenlik sınırları

- Resmi proje yalnızca `D:\Veresiye-GitHub`dır.
- Yedek yalnızca `C:\Veresiye-Güvenlik-Yedeği` altında tutulur.
- Yedek hiçbir zaman çalışma projesi olarak kullanılmaz.
- Kaynak dosyalar yedekleme sırasında değiştirilmez.
- Eski yedekler otomatik silinmez.
- Git commit ve push otomatik yapılmaz.
- Branch değiştirme, reset, rebase ve Git geçmişini değiştirme otomatik yapılmaz.
- Üretim veritabanına ve kurulu Veresiye programına müdahale edilmez.
- Seagate disk onarımı otomatik başlatılmaz.
- Yedekleme başarısızsa kullanıcıya açıkça bildirilir.
