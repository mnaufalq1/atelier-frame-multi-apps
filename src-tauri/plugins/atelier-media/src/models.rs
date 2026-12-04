use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatusResponse {
    pub initialized: bool,
    pub has_ytdlp: bool,
    pub has_ffmpeg: bool,
    pub is_android: bool,
    pub ytdlp_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectMediaRequest {
    pub url: String,
    pub cookies_txt: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectMediaStream {
    pub label: String,
    pub format: String,
    pub quality: String,
    pub max_height: Option<u32>,
    pub mode: String,
    pub size_bytes: Option<u64>,
    pub download_url: String,
    pub mime_type: String,
    pub is_audio_only: bool,
    pub is_image: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectMediaResponse {
    pub title: String,
    pub author: Option<String>,
    pub duration_sec: Option<f64>,
    pub source_host: String,
    pub thumbnail_url: Option<String>,
    pub streams: Vec<InspectMediaStream>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadMediaRequest {
    pub url: String,
    pub mode: String,
    pub max_height: Option<u32>,
    pub title: Option<String>,
    pub output_dir: Option<String>,
    pub cookies_txt: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadMediaResponse {
    pub file_path: String,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub mime_type: String,
    pub saved_to_gallery: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertVideoRequest {
    pub input_path: String,
    pub output_path: String,
    pub args: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertVideoResponse {
    pub output_path: String,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateExtractorResponse {
    pub updated: bool,
    pub status: String,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportedFileRequest {
    pub file_name: String,
    pub mime_type: String,
    pub base64_data: Option<String>,
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveExportedFileResponse {
    pub file_path: String,
    pub file_name: String,
    pub file_size_bytes: u64,
    pub destination_label: String,
    pub saved_to_gallery: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPermissionsStatus {
    pub storage_granted: bool,
    pub notifications_granted: bool,
    pub all_granted: bool,
    pub missing_count: usize,
    pub is_android: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickerPayloadItem {
    pub base64_webp: String,
    pub emojis: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddWhatsAppStickerPackRequest {
    pub pack_name: String,
    pub publisher: String,
    pub tray_base64_png: String,
    pub stickers: Vec<StickerPayloadItem>,
    pub animated: Option<bool>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddWhatsAppStickerPackResponse {
    pub launched: bool,
    pub pack_id: String,
    pub pack_name: String,
    pub sticker_count: usize,
}

