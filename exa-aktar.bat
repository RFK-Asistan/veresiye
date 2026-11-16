@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  echo Kullanim: exa-aktar.bat "yedek.exa" [--yaz]
  echo Ornek onizleme: exa-aktar.bat "C:\Users\...\16.11.2026.exa"
  echo Ornek aktarim : exa-aktar.bat "C:\Users\...\16.11.2026.exa" --yaz
  exit /b 1
)
node --disable-warning=ExperimentalWarning src\exa-aktar.js %*
exit /b %ERRORLEVEL%
