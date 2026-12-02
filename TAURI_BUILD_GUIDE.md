# Atelier Frame — Tauri 2 Desktop & Mobile Build Guide

Atelier Frame is architected for **Desktop (Windows, macOS, Linux)** and **Mobile (Android, iOS)** using **React + TypeScript + Tauri 2 + Rust**.

## Prerequisites
- **Node.js** 20+
- **Rust** (`rustup`, `cargo`)
- **Tauri CLI v2**: `npm install -D @tauri-apps/cli@latest`
- Optional desktop media sidecars on PATH: `ffmpeg` and `yt-dlp`

## Desktop Commands (Windows / macOS / Linux)
```bash
# Development window with live Vite reload
npx tauri dev

# Production native installer (.dmg, .msi, .AppImage / .deb)
npx tauri build
```

## Mobile Commands (Android & iOS)
```bash
# Initialize mobile targets once
npx tauri android init
npx tauri ios init

# Run or build on Android / iOS
npx tauri android dev
npx tauri android build
npx tauri ios dev
npx tauri ios build
```

## AI API Key Configuration
Open **Settings** inside Atelier Frame to enter your Gemini API key manually. In Tauri 2 builds, settings are persisted via Rust to the native `app_config_dir` (`atelier_settings.json`).
