@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Veresiye
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js bulunamadi.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:8733"
node --disable-warning=ExperimentalWarning src\server.js
echo.
echo Program kapandi.
pause
