@echo off
setlocal
cd /d "%~dp0"

where node > nul 2> nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Install Node 22+ from https://nodejs.org and run this again.
  pause
  exit /b 1
)

if not exist ".env" (
  echo Creating .env from .env.example...
  copy ".env.example" ".env" >nul
)

echo Installing/updating dependencies from package.json...
call npm install
call npm audit fix
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Rust/Cargo is not installed. Install it from https://rustup.rs and run this again.
  pause
  exit /b 1
)

echo Starting Tauri app. Make sure the backend is running on http://localhost:5000
call npm run tauri dev
pause
