@echo off
cd /d "%~dp0"
node serve.mjs --open
if errorlevel 1 (
  echo.
  echo Oyun sunucusu baslatilamadi. Node.js kurulu oldugunu kontrol et.
  pause
)
