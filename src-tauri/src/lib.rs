use base64::{engine::general_purpose::STANDARD, Engine};
use image::imageops::FilterType;
use image::ImageFormat;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::process::Command;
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
            download_universal_mp4_ytdlp
        ])
        .run(tauri::generate_context!())
        .expect("error while running Atelier Frame");
}
