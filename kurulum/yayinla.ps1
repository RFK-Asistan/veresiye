param(
  [switch]$Yayinla,
  [string]$Onay = ""
)
$ErrorActionPreference = "Stop"
if (-not $Yayinla -or $Onay -ne "Bu surumu GitHub'a yayinla") {
  throw "Yayinlama yapilmadi. Bu komut yalnizca acik yayin talimatiyla, -Yayinla ve -Onay 'Bu surumu GitHub'a yayinla' birlikte verilirse calisir. 'Surumu hazirla' yayinlama degildir."
}

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$dirty = git status --porcelain
if ($dirty) { throw "Calisma agaci temiz degil. Yayinlamadan once kayitlar gozden gecirilmeli." }
$branch = git rev-parse --abbrev-ref HEAD
if ($branch -ne "eczane-1.1.3") { throw "Yayin dalı eczane-1.1.3 degil: $branch" }

$node = "C:\Program Files\nodejs\node.exe"
$versionSource = Get-Content (Join-Path $Root "src\version.js") -Raw
if ($versionSource -notmatch 'APP_VERSION = "([^"]+)"') { throw "Surum okunamadi." }
$surum = $Matches[1]
if ($surum -notmatch '^\d+\.\d+\.\d+$') { throw "Surum bicimi gecersiz." }

& $node --disable-warning=ExperimentalWarning --test --test-skip-pattern "hizmet süreci kapanınca" (Join-Path $Root "test\*.js")
if ($LASTEXITCODE -ne 0) { throw "Testler yayinlamaya izin vermedi." }

$setupAd = "Veresiye-$surum-Setup"
$setup = Join-Path $Root "kurulum\cikti\$setupAd.exe"
$paket = Join-Path $Root "kurulum\cikti\veresiye-guncelleme-$surum.zip"
$ozetDosya = "$paket.sha256"
if (-not (Test-Path $setup) -or -not (Test-Path $paket) -or -not (Test-Path $ozetDosya)) {
  throw "Setup veya guncelleme paketi yok. Once paketle.ps1 calismali. Var olan dosyanin uzerine yazilmaz."
}
$ozetSatir = (Get-Content $ozetDosya -Raw).Trim()
$hash = (Get-FileHash $paket -Algorithm SHA256).Hash.ToLower()
if ($ozetSatir -notlike "$hash*") { throw "Guncelleme paketi ozeti tutmuyor." }

$tag = "v$surum"
$onceki = $ErrorActionPreference
$ErrorActionPreference = "Continue"
gh release view $tag --repo RFK-Asistan/veresiye 1>$null 2>$null
$var = $LASTEXITCODE
$ErrorActionPreference = $onceki
if ($var -eq 0) { throw "Bu surum zaten yayinda: $tag" }
gh release create $tag $setup $paket $ozetDosya --repo RFK-Asistan/veresiye --title "Veresiye $surum" --notes "Veresiye $surum kararli surum."
if ($LASTEXITCODE -ne 0) { throw "GitHub Release olusturulamadi." }
gh release view $tag --repo RFK-Asistan/veresiye
if ($LASTEXITCODE -ne 0) { throw "Release dogrulanamadi." }
Write-Output "Yayinlandi: $tag"
