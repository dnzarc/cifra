@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update-desktop.ps1"
if errorlevel 1 (
  echo Could not update Cifra Vault. Close the app and check the shortcut.
  pause
  exit /b 1
)
echo Cifra Vault shortcut updated.
timeout /t 3 >nul
