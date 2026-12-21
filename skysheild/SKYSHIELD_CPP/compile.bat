@echo off
cd /d "%~dp0"
where g++ >nul 2>nul
if errorlevel 1 (
  echo g++ was not found. Install MinGW-w64 or MSYS2 and add its bin folder to PATH.
  pause
  exit /b 1
)
if not exist backend mkdir backend
g++ -std=c++17 -O2 -Wall -Wextra backend\main.cpp -o backend\skyshield.exe
if errorlevel 1 (
  echo Compilation failed.
  pause
  exit /b 1
)
echo C++ engine compiled successfully.
pause
