# Atelier Frame — Android APK / AAB Build Guide

This project includes a dedicated Tauri 2 Mobile plugin (`plugins/atelier-media`) that bundles **youtubedl-android**, **FFmpeg**, and **aria2c** directly inside the Android APK so Video Downloader and Video Conversion run locally on Android devices without requiring an external backend server.

## Prerequisites (Local Computer)
1. **Node.js 20+** and **Rust** (`rustup`) with Android targets:
   ```bash
   rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
   ```
2. **Android Studio** with Android SDK (API 35), Android SDK Platform-Tools, and **NDK** installed (`ANDROID_HOME` and `NDK_HOME` environment variables configured).
3. Install project dependencies:
   ```bash
   npm install
   ```

## Generate Android Project & Build APK
1. Initialize the Tauri Android project (`src-tauri/gen/android`):
   ```bash
   npx tauri android init
   ```
2. Ensure **JitPack** is enabled in `src-tauri/gen/android/settings.gradle` (or `build.gradle.kts`) so Gradle resolves `io.github.junkfood02.youtubedl-android`:
   ```kotlin
   dependencyResolutionManagement {
       repositories {
           google()
           mavenCentral()
           maven { url = uri("https://jitpack.io") }
       }
   }
   ```
3. Build a universal or split-ABI APK / Play Store AAB:
   ```bash
   # Build release APK (split per ABI for smaller download size)
   npx tauri android build --apk --target aarch64

   # Or build Android App Bundle (.aab)
   npx tauri android build --aab
   ```

## Bridge Overview
- **Rust Plugin Crate**: `src-tauri/plugins/atelier-media` (`tauri-plugin-atelier-media`)
- **Kotlin Native Plugin**: `src-tauri/plugins/atelier-media/android/src/main/java/com/atelierframe/media/AtelierMediaPlugin.kt`
- **Frontend Bridge**: Automatically invoked via `plugin:atelier-media|*` commands when running inside the installed Android APK, saving verified MP4/MP3 outputs directly to `Movies/AtelierFrame` or `Music/AtelierFrame` via Android `MediaStore`.
