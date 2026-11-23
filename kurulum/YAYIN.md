# Veresiye sürüm yayını

GitHub Release, kurulu ana makinelerin baktığı kararlı dağıtım yeridir. Taslak ve ön sürüm müşteriye gitmez.

“Sürümü hazırla” yayın değildir. Setup ve `veresiye-guncelleme-X.Y.Z.zip` yerelde üretilir, GitHub’a yüklenmez.

“Bu sürümü GitHub’a yayınla” talimatı yayınlamadır. O zaman:

1. Çalışma ağacı ve dal gözden geçirilir.
2. Sürüm `src\version.js` içindedir.
3. Testler çalışır. `hizmet süreci kapanınca` testi, lisans programı 8765 portunu kullanıyorsa atlanır.
4. `kurulum\paketle.ps1` yeni bir setup ve aynı sürümün güncelleme paketini üretir. Var olan dosyanın üzerine yazılmaz.
5. Paketin SHA-256 özeti `veresiye-guncelleme-X.Y.Z.zip.sha256` dosyasındadır.
6. `kurulum\yayinla.ps1 -Yayinla -Onay "Bu surumu GitHub'a yayinla"` Release’i oluşturur.

Komut, onay metni olmadan hiçbir şey yüklemez. Jeton ve gizli anahtar bu dosyalara yazılmaz. GitHub hesabı bu bilgisayarda `gh auth login` ile açık olmalıdır. Yayın deposu `RFK-Asistan/veresiye`dir.

Ana makine `releases/latest` üzerinden yalnız kararlı sürümü alır. Terminal paketi GitHub’dan değil, ana makinedeki `/api/guncelleme/paket` adresinden gelir.
