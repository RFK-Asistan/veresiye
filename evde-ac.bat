@echo off
setlocal
cd /d "%~dp0"
echo.
echo Veresiye proje klasoru:
echo   %CD%
echo.

where cursor >nul 2>nul
if %ERRORLEVEL%==0 (
  echo Cursor aciliyor...
  start "" cursor "%CD%"
) else (
  echo Cursor komutu bulunamadi.
  echo Cursor'da File - Open Folder ile su klasoru secin:
  echo   %CD%
  explorer "%CD%"
)

echo.
echo Gelistirme sunucusu icin:  npm start
echo Test icin:                 npm test
echo Notlar:                    EVDE-DEVAM.txt
echo.
pause
