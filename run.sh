#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Install Node 22+ from https://nodejs.org and run this again."
  exit 1
fi

if [ ! -f ".env" ]; then
  echo "Creating .env from .env.example..."
  cp ".env.example" ".env"
fi

echo "Installing/updating dependencies from package.json..."
if ! npm install; then
  echo "[ERROR] npm install failed."
  exit 1
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "[ERROR] Rust/Cargo is not installed. Install it from https://rustup.rs and run this again."
  exit 1
fi

echo "Starting Tauri app. Make sure the backend is running on http://localhost:5000"
npm run tauri dev
