param(
  [string]$Ad = "",
  [string]$GuncellemeAd = ""
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Stage = Join-Path $env:TEMP "veresiye-paket-stage"
$Out = Join-Path $env:TEMP "veresiye-paket-out"
$Final = Join-Path $PSScriptRoot "cikti"
$Iscc = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
$Csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$Node = "C:\Program Files\nodejs\node.exe"

if (-not (Test-Path $Iscc)) { throw "Inno Setup bulunamadi." }
if (-not (Test-Path $Csc)) { throw "csc bulunamadi." }
if (-not (Test-Path $Node)) { throw "Node.js 24 bulunamadi." }
$version = & $Node -v
if ($version -notlike "v24.14.*") { throw "Node $version paket icin uygun degil." }

$versionSource = Get-Content (Join-Path $Root "src\version.js") -Raw
if ($versionSource -notmatch 'APP_VERSION = "([^"]+)"') { throw "Uygulama surumu okunamadi." }
$appVersion = $Matches[1]
if (-not $Ad) { $Ad = "Veresiye-$appVersion-Setup" }

if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "src") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "public") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "hizmet") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "runtime") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "terminal") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "assets") | Out-Null
if (Test-Path $Out) { Remove-Item $Out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
New-Item -ItemType Directory -Force -Path $Final | Out-Null

Copy-Item (Join-Path $Root "src\*") (Join-Path $Stage "src") -Recurse -Force
Copy-Item (Join-Path $Root "public\*") (Join-Path $Stage "public") -Recurse -Force
Copy-Item (Join-Path $Root "hizmet\VeresiyeHizmet.cs") (Join-Path $Stage "hizmet")
Copy-Item (Join-Path $Root "hizmet\hizmet.ps1") (Join-Path $Stage "hizmet")
Copy-Item (Join-Path $Root "hizmet\asInvoker.manifest") (Join-Path $Stage "hizmet")
Copy-Item (Join-Path $Root "terminal\VeresiyeTerminal.cs") (Join-Path $Stage "terminal")
Copy-Item (Join-Path $Root "assets\veresiye.ico") (Join-Path $Stage "assets")
Copy-Item (Join-Path $PSScriptRoot "Veresiye.url") $Stage
Set-Content -Path (Join-Path $Stage "surum.txt") -Value $appVersion -Encoding ascii
Copy-Item $Node (Join-Path $Stage "runtime\node.exe")

$forbidden = Get-ChildItem $Stage -Recurse -File | Where-Object {
  $_.Extension -in ".db", ".db-wal", ".db-shm" -or $_.Name -like "*-wal" -or $_.Name -like "*-shm" -or ($_.Extension -eq ".db" -and $_.Name -like "*yedek*")
}
if ($forbidden) { throw "Paket asamasi veri dosyasi iceriyor: $($forbidden.FullName -join ', ')" }

$manifest = Join-Path $Stage "hizmet\asInvoker.manifest"
& $Csc /nologo /target:winexe /optimize+ /r:System.ServiceProcess.dll "/win32manifest:$manifest" "/out:$(Join-Path $Stage 'hizmet\VeresiyeHizmet.exe')" (Join-Path $Stage "hizmet\VeresiyeHizmet.cs")
if ($LASTEXITCODE -ne 0) { throw "Hizmet programi derlenemedi." }
$icon = Join-Path $Root "assets\veresiye.ico"
$webRoot = Join-Path $Root "masaustu\lib"
$webCore = Join-Path $webRoot "Microsoft.Web.WebView2.Core.dll"
$webForms = Join-Path $webRoot "Microsoft.Web.WebView2.WinForms.dll"
$webLoader = Join-Path $webRoot "WebView2Loader.dll"
foreach ($dll in @($webCore, $webForms, $webLoader)) {
  if (-not (Test-Path $dll)) { throw "WebView2 dosyasi yok: $dll" }
  Copy-Item $dll $Stage
  Copy-Item $dll (Join-Path $Stage "terminal")
}
& $Csc /nologo /target:winexe /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" /r:System.Windows.Forms.dll /r:System.Drawing.dll "/r:$webCore" "/r:$webForms" "/out:$(Join-Path $Stage 'Veresiye.exe')" (Join-Path $Root "masaustu\VeresiyeMasaustu.cs")
if ($LASTEXITCODE -ne 0) { throw "Masaustu programi derlenemedi." }
& $Csc /nologo /target:winexe /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.IO.Compression.FileSystem.dll "/r:$webCore" "/r:$webForms" "/out:$(Join-Path $Stage 'terminal\VeresiyeTerminal.exe')" (Join-Path $Stage "terminal\VeresiyeTerminal.cs")
if ($LASTEXITCODE -ne 0) { throw "Terminal programi derlenemedi." }

if (-not $GuncellemeAd) { $GuncellemeAd = "veresiye-guncelleme-$appVersion.zip" }
$guncellemeZip = Join-Path $Final $GuncellemeAd
$guncellemeOzet = "$guncellemeZip.sha256"
if ((Test-Path $guncellemeZip) -or (Test-Path $guncellemeOzet)) { throw "Guncelleme paketi zaten var, uzerine yazilmadi: $guncellemeZip" }
New-Item -ItemType Directory -Force -Path (Join-Path $Stage "guncelleme") | Out-Null
& tar -a -c -f $guncellemeZip -C $Stage .
if ($LASTEXITCODE -ne 0) { throw "Guncelleme paketi olusturulamadi." }
$ozet = (Get-FileHash $guncellemeZip -Algorithm SHA256).Hash.ToLower()
Set-Content -Path $guncellemeOzet -Value "$ozet  $(Split-Path $guncellemeZip -Leaf)" -Encoding ascii
$manifest = @{ surum = $appVersion; paket = (Split-Path $guncellemeZip -Leaf); sha256 = $ozet } | ConvertTo-Json -Compress
Set-Content -Path (Join-Path $Stage "guncelleme\manifest.json") -Value $manifest -Encoding ascii
Copy-Item $guncellemeZip (Join-Path $Stage "guncelleme")
Copy-Item $guncellemeOzet (Join-Path $Stage "guncelleme")

$lisansBelgesi = Get-ChildItem $Stage -Recurse -File -Filter "*.lic.json" -ErrorAction SilentlyContinue
if ($lisansBelgesi) { throw "Paket lisans belgesi iceriyor: $($lisansBelgesi.FullName -join ', ')" }

$setup = Join-Path $Out "$Ad.exe"
$hedef = Join-Path $Final "$Ad.exe"
if (Test-Path $hedef) { throw "Kurulum dosyasi zaten var, uzerine yazilmadi: $hedef" }

& $Iscc "/DStage=$Stage" "/DOutDir=$Out" "/DAppVersion=$appVersion" "/DSetupName=$Ad" (Join-Path $PSScriptRoot "veresiye.iss")
if ($LASTEXITCODE -ne 0) { throw "Kurulum dosyasi olusturulamadi." }

if (-not (Test-Path $setup)) { throw "Setup.exe yok." }
Copy-Item $setup $hedef
Write-Output $hedef
Write-Output ((Get-Item $hedef).Length)
