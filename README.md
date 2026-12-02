# Atelier Frame — Desktop & Mobile Media Studio

Atelier Frame adalah aplikasi studio kreatif lintas platform (**Desktop & Android**) dengan 10 alat pengolah foto, video, dokumen PDF, dan pengunduh media sosial dalam satu ruang kerja bertema gelap.

## Fitur Utama

1. **Photo HD** — Upscale resolusi gambar `2x`–`4x`, penajaman detail, serta opsi restorasi AI.
2. **Background Eraser** — Hapus latar belakang otomatis dengan model neural di perangkat ditambah kanvas edit manual (*Erase Brush*, *Restore Brush*, *Magic Wand*, dan *Undo/Redo*).
3. **Photo Studio** — Koreksi warna, filter film LUT, crop rasio, dan histogram langsung.
4. **Photo Converter** — Konversi antar format PNG, JPG, WebP, BMP, dan ICO.
5. **WA Sticker Maker** — Buat stiker WhatsApp `512×512` dengan garis tepi (*die-cut*) dan pratinjau obrolan.
6. **Video Studio** — Potong durasi (*trim*), atur kecepatan, rasio aspek, filter warna, dan teks overlay.
7. **Video Converter** — Konversi video ke WebM, MP4, GIF animasi, atau audio WAV.
8. **Social & Pinterest Downloader** — Unduh video, audio MP3, dan cover dari YouTube, TikTok, Instagram, Facebook, dan Pinterest dalam format MP4 kompatibel semua perangkat.
9. **PDF Maker** — Gabungkan gambar dan dokumen ke PDF, atur urutan/rotasi halaman, serta ekstrak teks OCR.
10. **File Optimizer** — Kompres gambar & PDF secara massal dan ekspor sebagai arsip ZIP.

---

## Panduan Build APK Android Otomatis via GitHub Actions (Tanpa Install Android Studio)

Proyek ini sudah dilengkapi workflow otomatis di `.github/workflows/build-android.yml` sehingga GitHub akan mem-build file `.apk` di cloud untuk Anda.

### Langkah-langkah:

1. **Upload / Push proyek ini ke GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial commit Atelier Frame"
   git branch -M main
   git remote add origin https://github.com/USERNAME/NAMA_REPO.git
   git push -u origin main
   ```
2. **Jalankan Build di GitHub Actions:**
   - Buka repository Anda di GitHub lalu klik tab **Actions**.
   - Pilih workflow **Build Android APK (Atelier Frame)**.
   - Workflow berjalan otomatis saat *push* ke branch `main`/`master`, atau Anda bisa klik **Run workflow** secara manual:
     - `build_mode`: pilih **`debug`** agar file `.apk` langsung ter-sign otomatis dan bisa langsung dipasang di HP Android tanpa setup keystore tambahan.
     - `target_abi`: pilih **`aarch64`** (cocok untuk hampir semua HP Android modern & ukuran build paling ringkas) atau **`all`** untuk semua arsitektur CPU.
3. **Unduh & Pasang APK di HP Android:**
   - Setelah status workflow berubah menjadi hijau (selesai ~8–15 menit pada build pertama, lebih cepat di build berikutnya karena cache Rust aktif), scroll ke bagian **Artifacts**.
   - Unduh **`atelier-frame-android-apk`**, ekstrak ZIP-nya, kirim file `.apk` ke HP Android, lalu install (aktifkan izin *Install from Unknown Sources* bila diminta).

> **Catatan tentang Fitur Video Downloader di APK Android:**
> Proyek ini sudah menyertakan bridge native Kotlin (`src-tauri/plugins/atelier-media`) yang menanamkan `youtubedl-android`, `FFmpeg`, dan `aria2c` langsung ke dalam APK sehingga Video Downloader & konversi video berjalan mandiri di perangkat Android dan langsung tersimpan ke folder **Movies/AtelierFrame** atau **Music/AtelierFrame**. Di menu **Settings**, tersedia tombol **Update Downloader** untuk memperbarui database extractor langsung dari HP saat dibutuhkan.

---

## Panduan Menjalankan & Build Manual di Komputer Lokal

### 1. Menjalankan Mode Web / Cloud Server (Lokal)

Prasyarat: **Node.js 20+** (opsional: `ffmpeg` dan `yt-dlp` terpasang di `PATH` sistem untuk server downloader).

```bash
npm install --legacy-peer-deps
npm run dev
```

Aplikasi akan berjalan di `http://localhost:3000`.

### 2. Build APK Android Manual di Laptop

Prasyarat:
- **Node.js 20+**
- **Rust** (`rustup`) dengan target Android:
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
  ```
- **Android Studio** dengan **Android SDK (API 35)**, **Platform Tools**, dan **NDK** terpasang (`ANDROID_HOME` dan `NDK_HOME` sudah diatur di environment variable).

Langkah build:
```bash
# 1. Install dependensi web
npm install --legacy-peer-deps

# 2. Inisialisasi folder proyek Android (sekali saja)
npx --yes @tauri-apps/cli@^2 android init

# 3. Pastikan repositori JitPack terdaftar di src-tauri/gen/android/build.gradle.kts / settings.gradle:
#    maven { url = uri("https://jitpack.io") }

# 4. Build APK yang langsung bisa dipasang di HP:
npx --yes @tauri-apps/cli@^2 android build --apk --debug --target aarch64
```

File APK hasil build berada di:
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/` (atau folder `arm64-v8a/debug/`).

### 3. Build Aplikasi Desktop (Windows / macOS / Linux)

```bash
# Jalankan jendela desktop mode dev
npx --yes @tauri-apps/cli@^2 dev

# Build installer native (.exe / .msi / .dmg / .AppImage)
npx --yes @tauri-apps/cli@^2 build
```

---

## Pengaturan Kunci AI (Gemini API Key)

Buka menu **Settings & Device** di dalam aplikasi untuk memasukkan Gemini API Key Anda secara manual jika ingin menggunakan fitur AI Smart Router, restorasi Photo HD AI, atau OCR PDF. Kunci disimpan secara lokal di perangkat Anda.
