@echo off
cd /d "%~dp0"
if not exist backend\skyshield.exe (
  echo C++ engine is not compiled yet. Run compile.bat first.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js first.
  pause
  exit /b 1
)
node server.js
pause
