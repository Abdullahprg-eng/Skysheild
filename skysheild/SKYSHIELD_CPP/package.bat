@echo off
setlocal
cd /d "%~dp0"
echo ============================================
echo       SKYSHIELD SINGLE-EXE BUILDER
echo ============================================
where g++ >nul 2>nul
if errorlevel 1 (
  echo ERROR: g++ not found. Install MinGW-w64 or MSYS2 and add g++ to PATH.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js not found. Install Node.js LTS first.
  pause
  exit /b 1
)
echo [1/4] Compiling C++ simulation...
if not exist backend mkdir backend
g++ -std=c++17 -O2 -Wall -Wextra backend\main.cpp -o backend\skyshield.exe
if errorlevel 1 (
  echo C++ compilation failed.
  pause
  exit /b 1
)
echo [2/4] Installing packaging tool...
call npm install
if errorlevel 1 (
  echo npm install failed. Check your internet connection and Node.js installation.
  pause
  exit /b 1
)
echo [3/4] Creating standalone Windows EXE...
if not exist dist mkdir dist
call npx pkg . --targets node18-win-x64 --output dist\SKYSHIELD.exe
if errorlevel 1 (
  echo Packaging failed.
  pause
  exit /b 1
)
echo [4/4] Done!
echo.
echo Your single-file application is:
echo %CD%\dist\SKYSHIELD.exe
echo.
echo Copy SKYSHIELD.exe anywhere and double-click it.
echo Node.js and g++ are NOT required on the computer that runs the finished EXE.
pause
