use base64::{engine::general_purpose::STANDARD, Engine};
use image::imageops::FilterType;
use image::ImageFormat;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_atelier_media::AtelierMediaExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub platform: String,
    pub arch: String,
    pub is_mobile: bool,
    pub cpu_cores: usize,
    pub has_ffmpeg: bool,
    pub has_ytdlp: bool,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeStudioSettings {
    #[serde(default)]
    pub gemini_api_key: String,
    #[serde(default)]
    pub text_model: String,
    #[serde(default)]
    pub image_model: String,
    #[serde(default)]
    pub default_image_format: String,
    #[serde(default)]
    pub default_quality: u8,
    #[serde(default)]
    pub companion_server_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessedImageResult {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportedFileResult {
    pub file_path: String,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub destination_label: String,
    pub saved_to_gallery: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscodedVideoResult {
    pub data_url: String,
    pub mime_type: String,
    pub file_size_bytes: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct StickerPackInputItem {
    pub base64_webp: String,
    pub emojis: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPermissionsResult {
    pub storage_granted: bool,
    pub notifications_granted: bool,
    pub all_granted: bool,
    pub missing_count: usize,
    pub is_android: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsAppStickerPackResult {
    pub launched: bool,
    pub pack_id: String,
    pub pack_name: String,
    pub sticker_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiHealthResult {
    pub ok: bool,
    pub message: String,
    pub source: Option<String>,
    pub code: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAnalyzePayload {
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub prompt: String,
    pub context_tool: String,
    pub image_base64: Option<String>,
    pub mime_type: Option<String>,
    pub file_meta: Option<serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageEditPayload {
    pub api_key: Option<String>,
    pub mode: String,
    pub image_base64: String,
    pub mime_type: String,
    pub prompt: Option<String>,
    pub preferred_model: Option<String>,
    pub image_size: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageEditResult {
    pub image_data_url: String,
    pub model_used: String,
    pub notes: String,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config directory: {e}"))?;
    Ok(dir.join("atelier_settings.json"))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn check_binary(cmd: &str) -> bool {
    Command::new(cmd)
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[tauri::command]
async fn get_runtime_info(app: AppHandle) -> RuntimeInfo {
    let is_mobile = cfg!(any(target_os = "android", target_os = "ios"));
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    #[cfg(target_os = "android")]
    let (has_ffmpeg, has_ytdlp) = tokio::task::spawn_blocking(move || {
        match app.atelier_media().get_engine_status() {
            Ok(status) => (status.has_ffmpeg, status.has_ytdlp),
            Err(_) => (true, true),
        }
    })
    .await
    .unwrap_or((true, true));

    #[cfg(not(target_os = "android"))]
    let (has_ffmpeg, has_ytdlp) = {
        let _ = app;
        tokio::task::spawn_blocking(|| (check_binary("ffmpeg"), check_binary("yt-dlp")))
            .await
            .unwrap_or((false, false))
    };

    RuntimeInfo {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        is_mobile,
        cpu_cores,
        has_ffmpeg,
        has_ytdlp,
    }
}

#[tauri::command]
fn save_studio_settings(app: AppHandle, settings: NativeStudioSettings) -> Result<(), String> {
    let path = settings_path(&app)?;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_studio_settings(app: AppHandle) -> Result<NativeStudioSettings, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(NativeStudioSettings {
            gemini_api_key: String::new(),
            text_model: "gemini-4-hydrogen".to_string(),
            image_model: "gemini-3.1-flash-lite-image".to_string(),
            default_image_format: "png".to_string(),
            default_quality: 90,
            companion_server_url: String::new(),
        });
    }
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&content).map_err(|e| e.to_string())
}

#[tauri::command]
fn upscale_and_enhance_image(
    base64_input: String,
    scale: u32,
    sharpen_sigma: f32,
    target_format: String,
) -> Result<ProcessedImageResult, String> {
    let clean = base64_input
        .split(',')
        .last()
        .unwrap_or(base64_input.as_str());
    let bytes = STANDARD
        .decode(clean)
        .map_err(|e| format!("Invalid base64 image: {e}"))?;
    let mut img = image::load_from_memory(&bytes).map_err(|e| format!("Decode failed: {e}"))?;

    let clamped_scale = scale.clamp(1, 4);
    if clamped_scale > 1 {
        let new_w = img.width().saturating_mul(clamped_scale);
        let new_h = img.height().saturating_mul(clamped_scale);
        img = img.resize_exact(new_w, new_h, FilterType::Lanczos3);
    }

    if sharpen_sigma > 0.0 {
        img = img.unsharpen(sharpen_sigma.clamp(0.3, 3.0), 4);
    }

    let (fmt, mime) = match target_format.to_lowercase().as_str() {
        "jpg" | "jpeg" => (ImageFormat::Jpeg, "image/jpeg"),
        "webp" => (ImageFormat::WebP, "image/webp"),
        "bmp" => (ImageFormat::Bmp, "image/bmp"),
        "ico" => (ImageFormat::Ico, "image/x-icon"),
        _ => (ImageFormat::Png, "image/png"),
    };

    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, fmt)
        .map_err(|e| format!("Encode failed: {e}"))?;
    let buf = out.into_inner();
    let encoded = STANDARD.encode(&buf);

    Ok(ProcessedImageResult {
        data_url: format!("data:{mime};base64,{encoded}"),
        width: img.width(),
        height: img.height(),
        size_bytes: buf.len(),
    })
}

#[tauri::command]
async fn convert_video_ffmpeg(
    app: AppHandle,
    input_path: String,
    output_path: String,
    args: Vec<String>,
) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let res = app
            .atelier_media()
            .convert_video(tauri_plugin_atelier_media::ConvertVideoRequest {
                input_path,
                output_path,
                args,
            })
            .map_err(|e| e.to_string())?;
        return Ok(res.output_path);
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, input_path, output_path, args);
        return Err("Mobile FFmpeg plugin runs on Android targets.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-y").arg("-i").arg(&input_path);
        for arg in args {
            cmd.arg(arg);
        }
        cmd.arg(&output_path);
        let output = cmd.output().map_err(|e| format!("Failed to launch ffmpeg: {e}"))?;
        if !output.status.success() {
            let err_msg = String::from_utf8_lossy(&output.stderr);
            return Err(format!("ffmpeg failed: {err_msg}"));
        }
        Ok(output_path)
    }
}

#[tauri::command]
async fn inspect_video_ytdlp(url: String) -> Result<String, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = url;
        return Err("yt-dlp inspection is available on Desktop builds.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let output = Command::new("yt-dlp")
            .arg("--dump-single-json")
            .arg("--no-warnings")
            .arg(&url)
            .output()
            .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    }
}

#[tauri::command]
async fn download_video_ytdlp(url: String, output_dir: String, format_spec: String) -> Result<String, String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (url, output_dir, format_spec);
        return Err("yt-dlp subprocess is available on Desktop builds.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let resolved_dir = if output_dir.trim().is_empty() {
            directories::UserDirs::new()
                .and_then(|u| u.download_dir().map(|p| p.to_path_buf()))
                .unwrap_or_else(std::env::temp_dir)
        } else {
            PathBuf::from(output_dir.trim())
        };
        fs::create_dir_all(&resolved_dir).map_err(|e| format!("Could not access download folder: {e}"))?;
        let template = format!("{}/%(title).60s.%(ext)s", resolved_dir.to_string_lossy().trim_end_matches('/'));
        let output = Command::new("yt-dlp")
            .arg("--no-playlist")
            .arg("-f")
            .arg(if format_spec.is_empty() { "bv*+ba/b" } else { &format_spec })
            .arg("--merge-output-format")
            .arg("mp4")
            .arg("--remux-video")
            .arg("mp4")
            .arg("--postprocessor-args")
            .arg("ffmpeg:-c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart")
            .arg("--print")
            .arg("after_move:filepath")
            .arg("-o")
            .arg(&template)
            .arg(&url)
            .output()
            .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
}

#[tauri::command]
async fn download_universal_mp4_ytdlp(
    app: AppHandle,
    url: String,
    output_dir: String,
    max_height: Option<u32>,
    mode: String,
) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let res = app
            .atelier_media()
            .download_universal_mp4(tauri_plugin_atelier_media::DownloadMediaRequest {
                url,
                mode,
                max_height,
                title: None,
                output_dir: if output_dir.trim().is_empty() {
                    None
                } else {
                    Some(output_dir)
                },
                cookies_txt: None,
            })
            .map_err(|e| e.to_string())?;
        return Ok(res.file_path);
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, url, output_dir, max_height, mode);
        return Err("Bundled mobile downloader runs on Android APK targets.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let resolved_dir = if output_dir.trim().is_empty() {
            directories::UserDirs::new()
                .and_then(|u| u.download_dir().map(|p| p.to_path_buf()))
                .unwrap_or_else(std::env::temp_dir)
        } else {
            PathBuf::from(output_dir.trim())
        };
        fs::create_dir_all(&resolved_dir).map_err(|e| format!("Could not access download folder: {e}"))?;
        let template = format!("{}/%(title).60s.%(ext)s", resolved_dir.to_string_lossy().trim_end_matches('/'));

        let mut cmd = Command::new("yt-dlp");
        cmd.arg("--no-warnings").arg("--no-playlist");

        if mode == "audio" {
            cmd.arg("-f")
                .arg("bestaudio/best")
                .arg("-x")
                .arg("--audio-format")
                .arg("mp3")
                .arg("--audio-quality")
                .arg("192K");
        } else {
            let fmt = match max_height {
                Some(h) => format!("bv*[height<={h}]+ba/b[height<={h}]/bv*+ba/b"),
                None => "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b".to_string(),
            };
            cmd.arg("-f")
                .arg(fmt)
                .arg("--merge-output-format")
                .arg("mp4")
                .arg("--remux-video")
                .arg("mp4")
                .arg("--postprocessor-args")
                .arg("ffmpeg:-c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart");
        }

        let output = cmd
            .arg("--print")
            .arg("after_move:filepath")
            .arg("-o")
            .arg(&template)
            .arg(&url)
            .output()
            .map_err(|e| format!("Failed to launch yt-dlp: {e}"))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }

        let saved_path = String::from_utf8_lossy(&output.stdout)
            .lines()
            .last()
            .unwrap_or("")
            .trim()
            .to_string();

        if saved_path.is_empty() {
            return Err("yt-dlp finished without reporting an output file path.".to_string());
        }

        let meta = fs::metadata(&saved_path).map_err(|e| format!("Saved file verification failed: {e}"))?;
        if meta.len() < 4096 {
            return Err("Downloaded file verification failed: output file is unexpectedly small.".to_string());
        }

        Ok(saved_path)
    }
}

#[tauri::command]
async fn save_exported_file(
    app: AppHandle,
    file_name: String,
    mime_type: String,
    base64_data: Option<String>,
    source_url: Option<String>,
) -> Result<SaveExportedFileResult, String> {
    #[cfg(target_os = "android")]
    {
        let res = tokio::task::spawn_blocking(move || {
            app.atelier_media().save_exported_file(
                tauri_plugin_atelier_media::SaveExportedFileRequest {
                    file_name,
                    mime_type,
                    base64_data,
                    source_url,
                },
            )
        })
        .await
        .map_err(|e| format!("Task gagal: {e}"))?
        .map_err(|e| e.to_string())?;

        return Ok(SaveExportedFileResult {
            file_path: res.file_path,
            file_name: res.file_name,
            file_size_bytes: res.file_size_bytes,
            destination_label: res.destination_label,
            saved_to_gallery: res.saved_to_gallery,
        });
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, file_name, mime_type, base64_data, source_url);
        return Err("Save command is configured for Android and Desktop targets.".to_string());
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        let sanitized: String = file_name
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let clean_name = if sanitized.is_empty() {
            format!("atelier_export_{}.bin", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
        } else {
            sanitized
        };

        let ext = clean_name
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_lowercase();
        let lower_mime = mime_type.to_lowercase();
        let is_image = lower_mime.starts_with("image/")
            || matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "ico");
        let is_video = lower_mime.starts_with("video/")
            || matches!(ext.as_str(), "mp4" | "webm" | "mov" | "mkv" | "m4v");
        let is_audio = lower_mime.starts_with("audio/")
            || matches!(ext.as_str(), "mp3" | "wav" | "m4a" | "aac" | "ogg");

        let user_dirs = directories::UserDirs::new();
        let (base_dir, dest_label, is_gallery) = if is_image {
            (
                user_dirs
                    .as_ref()
                    .and_then(|u| u.picture_dir().map(|p| p.to_path_buf()))
                    .or_else(|| user_dirs.as_ref().and_then(|u| u.download_dir().map(|p| p.to_path_buf())))
                    .unwrap_or_else(std::env::temp_dir),
                "Pictures/AtelierFrame".to_string(),
                true,
            )
        } else if is_video {
            (
                user_dirs
                    .as_ref()
                    .and_then(|u| u.video_dir().map(|p| p.to_path_buf()))
                    .or_else(|| user_dirs.as_ref().and_then(|u| u.download_dir().map(|p| p.to_path_buf())))
                    .unwrap_or_else(std::env::temp_dir),
                "Videos/AtelierFrame".to_string(),
                true,
            )
        } else if is_audio {
            (
                user_dirs
                    .as_ref()
                    .and_then(|u| u.audio_dir().map(|p| p.to_path_buf()))
                    .or_else(|| user_dirs.as_ref().and_then(|u| u.download_dir().map(|p| p.to_path_buf())))
                    .unwrap_or_else(std::env::temp_dir),
                "Music/AtelierFrame".to_string(),
                true,
            )
        } else {
            (
                user_dirs
                    .as_ref()
                    .and_then(|u| u.download_dir().map(|p| p.to_path_buf()))
                    .unwrap_or_else(std::env::temp_dir),
                "Downloads/AtelierFrame".to_string(),
                false,
            )
        };

        let target_dir = base_dir.join("AtelierFrame");
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Could not prepare save folder: {e}"))?;

        let bytes = if let Some(b64) = base64_data.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let clean = b64.split(',').last().unwrap_or(b64);
            STANDARD
                .decode(clean)
                .map_err(|e| format!("Invalid base64 data: {e}"))?
        } else if let Some(url) = source_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let resp = reqwest::get(url)
                .await
                .map_err(|e| format!("Failed to fetch source file: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Server returned HTTP {}", resp.status()));
            }
            resp.bytes()
                .await
                .map_err(|e| format!("Failed to read response bytes: {e}"))?
                .to_vec()
        } else {
            return Err("No file data or source URL provided.".to_string());
        };

        let dest_path = target_dir.join(&clean_name);
        fs::write(&dest_path, &bytes).map_err(|e| format!("Failed to write file: {e}"))?;

        Ok(SaveExportedFileResult {
            file_path: dest_path.to_string_lossy().to_string(),
            file_name: clean_name,
            file_size_bytes: bytes.len() as u64,
            destination_label: dest_label,
            saved_to_gallery: is_gallery,
        })
    }
}

#[tauri::command]
async fn transcode_video_base64(
    app: AppHandle,
    base64_data: String,
    input_ext: String,
    target_format: String,
    bitrate_kbps: Option<u32>,
    fps: Option<u32>,
    exact_duration_sec: Option<f64>,
) -> Result<TranscodedVideoResult, String> {
    let clean = base64_data
        .split(',')
        .last()
        .unwrap_or(base64_data.as_str());
    let input_bytes = STANDARD
        .decode(clean)
        .map_err(|e| format!("Invalid base64 video: {e}"))?;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let temp_dir = app.path().temp_dir().unwrap_or_else(|_| std::env::temp_dir());
    let _ = fs::create_dir_all(&temp_dir);

    let safe_in_ext = if input_ext.trim().is_empty() { "webm" } else { input_ext.trim() };
    let safe_out_ext = if target_format.trim().is_empty() { "mp4" } else { target_format.trim() };
    let in_path = temp_dir.join(format!("atelier_in_{stamp}.{safe_in_ext}"));
    let out_path = temp_dir.join(format!("atelier_out_{stamp}.{safe_out_ext}"));

    fs::write(&in_path, &input_bytes)
        .map_err(|e| format!("Failed to write temp video: {e}"))?;

    let kbps = bitrate_kbps.unwrap_or(7500).clamp(500, 35000);
    let max_rate = ((kbps as f64) * 1.4).round() as u32;
    let buf_size = kbps * 2;
    let target_fps = if fps == Some(60) { 60 } else { 30 };

    let mut ffmpeg_args = if safe_out_ext.eq_ignore_ascii_case("mp4") {
        vec![
            "-r".to_string(),
            target_fps.to_string(),
            "-vsync".to_string(),
            "cfr".to_string(),
            "-c:v".to_string(),
            "libx264".to_string(),
            "-preset".to_string(),
            "veryfast".to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-b:v".to_string(),
            format!("{kbps}k"),
            "-maxrate".to_string(),
            format!("{max_rate}k"),
            "-bufsize".to_string(),
            format!("{buf_size}k"),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "192k".to_string(),
            "-ar".to_string(),
            "48000".to_string(),
            "-shortest".to_string(),
            "-movflags".to_string(),
            "+faststart".to_string(),
        ]
    } else {
        vec![
            "-r".to_string(),
            target_fps.to_string(),
            "-vsync".to_string(),
            "cfr".to_string(),
            "-b:v".to_string(),
            format!("{kbps}k"),
            "-maxrate".to_string(),
            format!("{max_rate}k"),
            "-bufsize".to_string(),
            format!("{buf_size}k"),
            "-shortest".to_string(),
        ]
    };

    if let Some(dur) = exact_duration_sec {
        if dur.is_finite() && dur > 0.1 && dur < 7200.0 {
            ffmpeg_args.push("-t".to_string());
            ffmpeg_args.push(format!("{dur:.3}"));
        }
    }

    let convert_res = convert_video_ffmpeg(
        app,
        in_path.to_string_lossy().to_string(),
        out_path.to_string_lossy().to_string(),
        ffmpeg_args,
    )
    .await;

    let _ = fs::remove_file(&in_path);

    match convert_res {
        Ok(final_out_path) => {
            let out_bytes = fs::read(&final_out_path)
                .map_err(|e| format!("Failed to read transcoded video: {e}"))?;
            let _ = fs::remove_file(&final_out_path);
            let mime = if safe_out_ext.eq_ignore_ascii_case("mp4") {
                "video/mp4"
            } else {
                "video/webm"
            };
            let encoded = STANDARD.encode(&out_bytes);
            Ok(TranscodedVideoResult {
                data_url: format!("data:{mime};base64,{encoded}"),
                mime_type: mime.to_string(),
                file_size_bytes: out_bytes.len(),
            })
        }
        Err(e) => {
            let _ = fs::remove_file(&out_path);
            Err(e)
        }
    }
}

#[tauri::command]
async fn check_app_permissions(app: AppHandle) -> Result<AppPermissionsResult, String> {
    #[cfg(target_os = "android")]
    {
        let res = tokio::task::spawn_blocking(move || app.atelier_media().check_app_permissions())
            .await
            .map_err(|e| format!("Permission task error: {e}"))?
            .map_err(|e| e.to_string())?;
        return Ok(AppPermissionsResult {
            storage_granted: res.storage_granted,
            notifications_granted: res.notifications_granted,
            all_granted: res.all_granted,
            missing_count: res.missing_count,
            is_android: res.is_android,
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(AppPermissionsResult {
            storage_granted: true,
            notifications_granted: true,
            all_granted: true,
            missing_count: 0,
            is_android: false,
        })
    }
}

#[tauri::command]
async fn request_app_permissions(app: AppHandle) -> Result<AppPermissionsResult, String> {
    #[cfg(target_os = "android")]
    {
        let res = tokio::task::spawn_blocking(move || app.atelier_media().request_app_permissions())
            .await
            .map_err(|e| format!("Permission task error: {e}"))?
            .map_err(|e| e.to_string())?;
        return Ok(AppPermissionsResult {
            storage_granted: res.storage_granted,
            notifications_granted: res.notifications_granted,
            all_granted: res.all_granted,
            missing_count: res.missing_count,
            is_android: res.is_android,
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(AppPermissionsResult {
            storage_granted: true,
            notifications_granted: true,
            all_granted: true,
            missing_count: 0,
            is_android: false,
        })
    }
}

#[tauri::command]
async fn add_whatsapp_sticker_pack(
    app: AppHandle,
    pack_name: String,
    publisher: String,
    tray_base64_png: String,
    stickers: Vec<StickerPackInputItem>,
    animated: Option<bool>,
) -> Result<WhatsAppStickerPackResult, String> {
    #[cfg(target_os = "android")]
    {
        let mapped = stickers
            .into_iter()
            .map(|s| tauri_plugin_atelier_media::StickerPayloadItem {
                base64_webp: s.base64_webp,
                emojis: s.emojis,
            })
            .collect();

        let res = tokio::task::spawn_blocking(move || {
            app.atelier_media().add_whatsapp_sticker_pack(
                tauri_plugin_atelier_media::AddWhatsAppStickerPackRequest {
                    pack_name,
                    publisher,
                    tray_base64_png,
                    stickers: mapped,
                    animated,
                },
            )
        })
        .await
        .map_err(|e| format!("Sticker task error: {e}"))?
        .map_err(|e| e.to_string())?;

        return Ok(WhatsAppStickerPackResult {
            launched: res.launched,
            pack_id: res.pack_id,
            pack_name: res.pack_name,
            sticker_count: res.sticker_count,
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, pack_name, publisher, tray_base64_png, stickers);
        Err("Tambah stiker langsung ke WhatsApp hanya tersedia di aplikasi Android.".to_string())
    }
}

fn resolve_native_gemini_key(app: &AppHandle, provided: Option<&str>) -> Option<String> {
    if let Some(raw) = provided {
        let trimmed = raw.trim();
        if trimmed.len() > 8 {
            return Some(trimmed.to_string());
        }
    }
    if let Ok(saved) = load_studio_settings(app.clone()) {
        let trimmed = saved.gemini_api_key.trim().to_string();
        if trimmed.len() > 8 {
            return Some(trimmed);
        }
    }
    None
}

fn build_gemini_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("NETWORK: Gagal menyiapkan koneksi HTTPS ({e})"))
}

fn map_gemini_http_error(status: reqwest::StatusCode, body_text: &str) -> (&'static str, String) {
    let parsed_msg = serde_json::from_str::<serde_json::Value>(body_text)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()).map(str::to_string))
        .unwrap_or_else(|| body_text.trim().to_string());
    let upper = parsed_msg.to_uppercase();
    let code_num = status.as_u16();

    if code_num == 400 || upper.contains("API_KEY_INVALID") || upper.contains("API KEY NOT VALID") {
        return (
            "INVALID_API_KEY",
            "INVALID_API_KEY: Kode API Gemini tidak valid. Periksa kembali kode API Anda di Pengaturan AI.".to_string(),
        );
    }
    if code_num == 403 || upper.contains("PERMISSION_DENIED") {
        return (
            "PERMISSION_DENIED",
            "PERMISSION_DENIED: Kode API tidak memiliki izin atau akses penagihan untuk model ini. Periksa di Pengaturan AI.".to_string(),
        );
    }
    if code_num == 429 || upper.contains("RESOURCE_EXHAUSTED") {
        return (
            "QUOTA_EXHAUSTED",
            "QUOTA_EXHAUSTED: Batas penggunaan atau kuota kode API tercapai. Coba lagi sebentar atau pilih model Cepat.".to_string(),
        );
    }
    if code_num == 404 || upper.contains("NOT_FOUND") {
        return (
            "MODEL_NOT_FOUND",
            "MODEL_NOT_FOUND: Model AI tidak tersedia untuk kode API ini. Coba ganti model di Pengaturan AI.".to_string(),
        );
    }
    let snippet: String = parsed_msg.chars().take(220).collect();
    ("AI_ERROR", format!("AI_ERROR: Layanan AI merespons HTTP {code_num} ({snippet})."))
}

fn strip_markdown_json_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(after_start) = trimmed.strip_prefix("```json").or_else(|| trimmed.strip_prefix("```")) {
        if let Some(end_idx) = after_start.rfind("```") {
            return after_start[..end_idx].trim();
        }
        return after_start.trim();
    }
    trimmed
}

#[tauri::command]
async fn gemini_ai_health(
    app: AppHandle,
    api_key: Option<String>,
    model: Option<String>,
) -> Result<AiHealthResult, String> {
    let key = match resolve_native_gemini_key(&app, api_key.as_deref()) {
        Some(k) => k,
        None => {
            return Ok(AiHealthResult {
                ok: false,
                message: "Kode API Gemini belum diisi. Masukkan kode API penyedia AI di Pengaturan untuk menjalankan AI langsung di APK.".to_string(),
                source: Some("missing_key".to_string()),
                code: Some("MISSING_API_KEY".to_string()),
            });
        }
    };

    let valid_model = match model.as_deref() {
        Some("gemini-4-neon") => "gemini-4-neon",
        _ => "gemini-4-hydrogen",
    };

    let client = build_gemini_http_client(30)?;
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{valid_model}:generateContent"
    );
    let body = json!({
        "contents": [{
            "role": "user",
            "parts": [{ "text": "Reply with exactly: OK" }]
        }]
    });

    let resp = match client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("x-goog-api-key", &key)
        .header("User-Agent", "aistudio-build")
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Ok(AiHealthResult {
                ok: false,
                message: if e.is_timeout() {
                    "Koneksi ke layanan AI habis waktu. Periksa koneksi internet perangkat Anda.".to_string()
                } else {
                    format!("Gagal menghubungi layanan AI: {e}")
                },
                source: Some("device-key".to_string()),
                code: Some("NETWORK".to_string()),
            });
        }
    };

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let (code, msg) = map_gemini_http_error(status, &text);
        let clean_msg = msg
            .split_once(": ")
            .map(|(_, rest)| rest.to_string())
            .unwrap_or(msg);
        return Ok(AiHealthResult {
            ok: false,
            message: clean_msg,
            source: Some("device-key".to_string()),
            code: Some(code.to_string()),
        });
    }

    Ok(AiHealthResult {
        ok: true,
        message: format!("Terhubung langsung ke penyedia AI Gemini menggunakan kode API perangkat ({valid_model})."),
        source: Some("device-key".to_string()),
        code: None,
    })
}

#[tauri::command]
async fn gemini_ai_analyze(
    app: AppHandle,
    payload: AiAnalyzePayload,
) -> Result<serde_json::Value, String> {
    let key = resolve_native_gemini_key(&app, payload.api_key.as_deref()).ok_or_else(|| {
        "MISSING_API_KEY: Kode API Gemini belum diisi. Buka Pengaturan AI untuk memasukkan kode API Anda.".to_string()
    })?;

    let valid_model = match payload.model.as_deref() {
        Some("gemini-4-neon") => "gemini-4-neon",
        _ => "gemini-4-hydrogen",
    };

    let mut parts: Vec<serde_json::Value> = Vec::new();
    if let Some(b64) = payload.image_base64.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let clean_b64 = b64.split(',').last().unwrap_or(b64);
        let mime = payload
            .mime_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("image/jpeg");
        parts.push(json!({
            "inlineData": {
                "mimeType": mime,
                "data": clean_b64
            }
        }));
    }

    let mut prompt_lines = vec![format!("Active studio context: {}.", payload.context_tool)];
    if let Some(meta) = payload.file_meta {
        prompt_lines.push(format!("File metadata: {}", meta));
    }
    prompt_lines.push(format!(
        "User request: {}",
        if payload.prompt.trim().is_empty() {
            "Analyze this media and suggest optimal creative adjustments."
        } else {
            payload.prompt.trim()
        }
    ));
    prompt_lines.push(
        "Respond in concise, practical studio language. Pick the best matching toolId from: photo-hd, bg-eraser, photo-studio, photo-convert, wa-sticker, video-studio, video-convert, video-downloader, pdf-maker, file-optimizer.".to_string()
    );
    parts.push(json!({ "text": prompt_lines.join("\n") }));

    let body = json!({
        "systemInstruction": {
            "parts": [{
                "text": "You are a senior multimedia post-production engineer inside Atelier Frame (a desktop and mobile studio). Give crisp, actionable technical advice, accurate OCR extraction when asked, and realistic adjustment values."
            }]
        },
        "contents": [{
            "role": "user",
            "parts": parts
        }],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "recommendedTool": { "type": "STRING" },
                    "headline": { "type": "STRING" },
                    "summary": { "type": "STRING" },
                    "extractedText": { "type": "STRING" },
                    "suggestedAdjustments": {
                        "type": "OBJECT",
                        "properties": {
                            "exposure": { "type": "NUMBER" },
                            "contrast": { "type": "NUMBER" },
                            "saturation": { "type": "NUMBER" },
                            "warmth": { "type": "NUMBER" },
                            "sharpness": { "type": "NUMBER" },
                            "quality": { "type": "NUMBER" }
                        }
                    }
                }
            }
        }
    });

    let client = build_gemini_http_client(45)?;
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{valid_model}:generateContent"
    );

    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("x-goog-api-key", &key)
        .header("User-Agent", "aistudio-build")
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "NETWORK: Analisis AI habis waktu. Coba lagi dengan koneksi internet yang stabil.".to_string()
            } else {
                format!("NETWORK: Gagal terhubung ke layanan AI ({e}).")
            }
        })?;

    let status = resp.status();
    let resp_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let (_, msg) = map_gemini_http_error(status, &resp_text);
        return Err(msg);
    }

    let root: serde_json::Value = serde_json::from_str(&resp_text)
        .map_err(|e| format!("AI_ERROR: Respons AI tidak dapat dibaca ({e})."))?;

    let raw_text = root
        .pointer("/candidates/0/content/parts")
        .and_then(|p| p.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();

    let clean_json = strip_markdown_json_fences(&raw_text);
    if clean_json.is_empty() {
        return Err("AI_ERROR: Layanan AI tidak mengembalikan hasil analisis.".to_string());
    }

    serde_json::from_str::<serde_json::Value>(clean_json)
        .map_err(|e| format!("AI_ERROR: Format analisis AI tidak valid ({e})."))
}

#[tauri::command]
async fn gemini_ai_image_edit(
    app: AppHandle,
    payload: AiImageEditPayload,
) -> Result<AiImageEditResult, String> {
    let key = resolve_native_gemini_key(&app, payload.api_key.as_deref()).ok_or_else(|| {
        "MISSING_API_KEY: Kode API Gemini belum diisi. Buka Pengaturan AI untuk memasukkan kode API Anda.".to_string()
    })?;

    let trimmed_b64 = payload.image_base64.trim();
    if trimmed_b64.is_empty() {
        return Err("Data gambar sumber diperlukan.".to_string());
    }
    let clean_b64 = trimmed_b64.split(',').last().unwrap_or(trimmed_b64);
    let mime = if payload.mime_type.trim().is_empty() {
        "image/jpeg"
    } else {
        payload.mime_type.trim()
    };

    let valid_model = match payload.preferred_model.as_deref() {
        Some("gemini-nano-banana-2.1") => "gemini-nano-banana-2.1",
        Some("gemini-3-pro-image") => "gemini-3-pro-image",
        _ => "gemini-3.1-flash-lite-image",
    };

    let task_prompt = match payload.prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => custom.to_string(),
        None => match payload.mode.as_str() {
            "bg-eraser" => "Isolate the primary foreground subject cleanly with crisp hair and edge fidelity, completely removing the original background and placing the subject onto a pure solid #FFFFFF studio backdrop with zero cast shadows so it can be cleanly matted.".to_string(),
            "wa-sticker" => "Isolate the main subject cleanly as an expressive sticker-ready cutout on a pure solid white background, enhancing clarity and vibrant edges.".to_string(),
            _ => "Upscale and restore this photograph to crisp high-definition clarity: sharpen micro-details, skin/fabric/surface textures, remove compression artifacts and noise while strictly preserving the exact composition, colors, and identity of the original image.".to_string(),
        },
    };

    let mut body = json!({
        "contents": [{
            "role": "user",
            "parts": [
                {
                    "inlineData": {
                        "mimeType": mime,
                        "data": clean_b64
                    }
                },
                { "text": task_prompt }
            ]
        }]
    });

    if valid_model == "gemini-nano-banana-2.1" {
        let size = match payload.image_size.as_deref() {
            Some("2K") => "2K",
            Some("4K") => "4K",
            _ => "1K",
        };
        if let Some(obj) = body.as_object_mut() {
            obj.insert(
                "generationConfig".to_string(),
                json!({
                    "imageConfig": {
                        "imageSize": size
                    }
                }),
            );
        }
    }

    let client = build_gemini_http_client(90)?;
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{valid_model}:generateContent"
    );

    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("x-goog-api-key", &key)
        .header("User-Agent", "aistudio-build")
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "NETWORK: Pemrosesan gambar AI habis waktu. Coba gunakan foto lebih kecil atau jaringan internet yang lebih stabil.".to_string()
            } else {
                format!("NETWORK: Gagal terhubung ke layanan AI ({e}).")
            }
        })?;

    let status = resp.status();
    let resp_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let (_, msg) = map_gemini_http_error(status, &resp_text);
        return Err(msg);
    }

    let root: serde_json::Value = serde_json::from_str(&resp_text)
        .map_err(|e| format!("AI_ERROR: Respons gambar AI tidak dapat dibaca ({e})."))?;

    let mut output_data_url: Option<String> = None;
    let mut notes = String::new();

    if let Some(parts) = root.pointer("/candidates/0/content/parts").and_then(|p| p.as_array()) {
        for part in parts {
            if let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data")) {
                if let Some(data) = inline.get("data").and_then(|d| d.as_str()) {
                    let out_mime = inline
                        .get("mimeType")
                        .or_else(|| inline.get("mime_type"))
                        .and_then(|m| m.as_str())
                        .unwrap_or("image/png");
                    output_data_url = Some(format!("data:{out_mime};base64,{data}"));
                }
            } else if let Some(txt) = part.get("text").and_then(|t| t.as_str()) {
                notes.push_str(txt);
            }
        }
    }

    let image_data_url = output_data_url.ok_or_else(|| {
        let trimmed_notes = notes.trim();
        if trimmed_notes.is_empty() {
            "AI_EMPTY_IMAGE: Model AI tidak mengembalikan gambar hasil. Coba foto lain atau gunakan mesin lokal.".to_string()
        } else {
            format!("AI_EMPTY_IMAGE: {trimmed_notes}")
        }
    })?;

    Ok(AiImageEditResult {
        image_data_url,
        model_used: valid_model.to_string(),
        notes: notes.trim().to_string(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_atelier_media::init())
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            save_studio_settings,
            load_studio_settings,
            upscale_and_enhance_image,
            convert_video_ffmpeg,
            inspect_video_ytdlp,
            download_video_ytdlp,
            download_universal_mp4_ytdlp,
            save_exported_file,
            transcode_video_base64,
            check_app_permissions,
            request_app_permissions,
            add_whatsapp_sticker_pack,
            gemini_ai_health,
            gemini_ai_analyze,
            gemini_ai_image_edit
        ])
        .run(tauri::generate_context!())
        .expect("error while running Atelier Frame");
}
