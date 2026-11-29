@echo off
chcp 65001 >nul
echo Retrait du poste synchroniseur MMTE / GUCE (Benin Control)
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0desinstaller-poste-synchro.ps1"
echo.
pause
