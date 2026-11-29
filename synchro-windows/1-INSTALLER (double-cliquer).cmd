@echo off
chcp 65001 >nul
echo Preparation du poste synchroniseur MMTE / GUCE (Benin Control)
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer-poste-synchro.ps1"
echo.
pause
