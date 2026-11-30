@echo off
cd /d "%~dp0"
set HF_HUB_DISABLE_SYMLINKS_WARNING=1
echo Abriendo el editor de porrismo en el navegador... (no cierres esta ventana)
".venv\Scripts\python.exe" app.py
pause
