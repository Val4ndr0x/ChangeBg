@echo off
rem Abre LONC: busca actualizaciones, instala lo que falte y arranca la app.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\abrir.ps1"
if errorlevel 1 pause
