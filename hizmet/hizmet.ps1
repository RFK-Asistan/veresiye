param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("kur", "kaldir", "baslat", "durdur", "durum")]
  [string]$Komut
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Node = Join-Path $Root "runtime\node.exe"
if (-not (Test-Path $Node)) { $Node = "node" }
& $Node --disable-warning=ExperimentalWarning src/service-control.js $Komut
exit $LASTEXITCODE
