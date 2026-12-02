@echo off
chcp 65001 >nul
title Red Segura - Servidor
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  No tienes Node.js instalado.
  echo  Descargalo de https://nodejs.org  ^(version LTS^) y vuelve a abrir este archivo.
  echo.
  pause
  exit /b
)

if not exist node_modules\better-sqlite3 goto instalar
if not exist node_modules\jose goto instalar
if not exist node_modules\dotenv goto instalar
if not exist node_modules\qrcode goto instalar
if not exist node_modules\express goto instalar
goto ejecutar

:instalar
echo Instalando dependencias...
call npm install

:ejecutar
start "" http://localhost:3000
node server.js
pause
