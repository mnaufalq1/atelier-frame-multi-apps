use serde::de::DeserializeOwned;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::*;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<AtelierMedia<R>> {
    Ok(AtelierMedia(app.clone()))
}

pub struct AtelierMedia<R: Runtime>(AppHandle<R>);

fn has_binary(cmd: &str) -> bool {
    Command::new(cmd)
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

impl<R: Runtime> AtelierMedia<R> {
    pub fn get_engine_status(&self) -> crate::Result<EngineStatusResponse> {
        let has_ytdlp = has_binary("yt-dlp");
        let has_ffmpeg = has_binary("ffmpeg");
        let ytdlp_version = if has_ytdlp {
            Command::new("yt-dlp")
                .arg("--version")
                .output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        } else {
            None
        };
        Ok(EngineStatusResponse {
            initialized: has_ytdlp || has_ffmpeg,
            has_ytdlp,
            has_ffmpeg,
            is_android: false,
            ytdlp_version,
        })
    }

    pub fn inspect_media(&self, payload: InspectMediaRequest) -> crate::Result<InspectMediaResponse> {
        let output = Command::new("yt-dlp")
            .arg("--dump-single-json")
            .arg("--no-warnings")
            .arg("--no-playlist")
            .arg(&payload.url)
            .output()
            .map_err(|e| crate::Error::Media(format!("Could not run desktop downloader: {e}")))?;

        if !output.status.success() {
            return Err(crate::Error::Media(
                String::from_utf8_lossy(&output.stderr).trim().to_string(),
            ));
        }

        let parsed: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| crate::Error::Media(format!("Invalid metadata response: {e}")))?;

        let title = parsed["title"].as_str().unwrap_or("Media Clip").to_string();
        let author = parsed["uploader"]
            .as_str()
            .or_else(|| parsed["channel"].as_str())
            .map(String::from);
        let duration_sec = parsed["duration"].as_f64();
        let source_host = parsed["webpage_url_domain"]
            .as_str()
            .unwrap_or("social")
            .to_string();
        let thumbnail_url = parsed["thumbnail"].as_str().map(String::from);

        let mut streams = Vec::new();
        if let Some(formats) = parsed["formats"].as_array() {
            let mut heights: Vec<u32> = formats
                .iter()
                .filter_map(|f| {
                    let vc = f["vcodec"].as_str().unwrap_or("none");
                    if vc != "none" {
                        f["height"].as_u64().map(|h| h as u32)
                    } else {
                        None
                    }
                })
                .filter(|h| *h <= 1080)
                .collect();
            heights.sort_unstable_by(|a, b| b.cmp(a));
            heights.dedup();

            let preview_url = formats
                .iter()
                .rev()
                .find(|f| {
                    f["url"].as_str().is_some()
                        && f["vcodec"].as_str().unwrap_or("none") != "none"
                        && f["acodec"].as_str().unwrap_or("none") != "none"
                })
                .and_then(|f| f["url"].as_str())
                .unwrap_or(payload.url.as_str())
                .to_string();

            for h in heights.into_iter().take(3) {
                streams.push(InspectMediaStream {
                    label: format!("Universal MP4 ({h}p · All Devices)"),
                    format: "MP4".into(),
                    quality: format!("{h}p"),
                    max_height: Some(h),
                    mode: "video".into(),
                    size_bytes: None,
                    download_url: preview_url.clone(),
                    mime_type: "video/mp4".into(),
                    is_audio_only: false,
                    is_image: false,
                });
            }

            streams.push(InspectMediaStream {
                label: "Audio Only (MP3 192kbps)".into(),
                format: "MP3".into(),
                quality: "192k".into(),
                max_height: None,
                mode: "audio".into(),
                size_bytes: None,
                download_url: preview_url,
                mime_type: "audio/mpeg".into(),
                is_audio_only: true,
                is_image: false,
            });
        }

        if let Some(thumb) = thumbnail_url.clone() {
            streams.push(InspectMediaStream {
                label: "Cover Thumbnail (JPG)".into(),
                format: "JPG".into(),
                quality: "Cover".into(),
                max_height: None,
                mode: "image".into(),
                size_bytes: None,
                download_url: thumb,
                mime_type: "image/jpeg".into(),
                is_audio_only: false,
                is_image: true,
            });
        }

        Ok(InspectMediaResponse {
            title,
            author,
            duration_sec,
            source_host,
            thumbnail_url,
            streams,
        })
    }

    pub fn download_universal_mp4(
        &self,
        payload: DownloadMediaRequest,
    ) -> crate::Result<DownloadMediaResponse> {
        let out_dir = payload
            .output_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        fs::create_dir_all(&out_dir)?;

        let template = format!(
            "{}/%(title).60s.%(ext)s",
            out_dir.to_string_lossy().trim_end_matches('/')
        );

        let mut cmd = Command::new("yt-dlp");
        cmd.arg("--no-warnings").arg("--no-playlist");

        if payload.mode == "audio" {
            cmd.arg("-f")
                .arg("bestaudio/best")
                .arg("-x")
                .arg("--audio-format")
                .arg("mp3")
                .arg("--audio-quality")
                .arg("192K");
        } else {
            let fmt = match payload.max_height {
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
            .arg(&payload.url)
            .output()
            .map_err(|e| crate::Error::Media(format!("Failed to start download: {e}")))?;

        if !output.status.success() {
            return Err(crate::Error::Media(
                String::from_utf8_lossy(&output.stderr).trim().to_string(),
            ));
        }

        let file_path = String::from_utf8_lossy(&output.stdout)
            .lines()
            .last()
            .unwrap_or("")
            .trim()
            .to_string();
        let meta = fs::metadata(&file_path)?;
        let file_name = PathBuf::from(&file_path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("media.mp4")
            .to_string();

        Ok(DownloadMediaResponse {
            file_path,
            file_name,
            file_size_bytes: meta.len(),
            mime_type: if payload.mode == "audio" {
                "audio/mpeg".into()
            } else {
                "video/mp4".into()
            },
            saved_to_gallery: false,
        })
    }

    pub fn convert_video(&self, payload: ConvertVideoRequest) -> crate::Result<ConvertVideoResponse> {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-y").arg("-i").arg(&payload.input_path);
        for arg in &payload.args {
            cmd.arg(arg);
        }
        cmd.arg(&payload.output_path);
        let out = cmd
            .output()
            .map_err(|e| crate::Error::Media(format!("Failed to run video converter: {e}")))?;
        if !out.status.success() {
            return Err(crate::Error::Media(
                String::from_utf8_lossy(&out.stderr).trim().to_string(),
            ));
        }
        let meta = fs::metadata(&payload.output_path)?;
        Ok(ConvertVideoResponse {
            output_path: payload.output_path,
            file_size_bytes: meta.len(),
        })
    }

    pub fn update_extractor(&self) -> crate::Result<UpdateExtractorResponse> {
        let out = Command::new("yt-dlp").arg("-U").output();
        match out {
            Ok(res) => Ok(UpdateExtractorResponse {
                updated: res.status.success(),
                status: String::from_utf8_lossy(&res.stdout).trim().to_string(),
                version: None,
            }),
            Err(e) => Err(crate::Error::Media(format!("Update unavailable: {e}"))),
        }
    }
}
