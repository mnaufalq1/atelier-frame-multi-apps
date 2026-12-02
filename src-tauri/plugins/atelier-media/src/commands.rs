use tauri::{command, AppHandle, Runtime};

use crate::models::*;
use crate::AtelierMediaExt;

#[command]
pub(crate) async fn get_engine_status<R: Runtime>(app: AppHandle<R>) -> crate::Result<EngineStatusResponse> {
    app.atelier_media().get_engine_status()
}

#[command]
pub(crate) async fn inspect_media<R: Runtime>(
    app: AppHandle<R>,
    payload: InspectMediaRequest,
) -> crate::Result<InspectMediaResponse> {
    app.atelier_media().inspect_media(payload)
}

#[command]
pub(crate) async fn download_universal_mp4<R: Runtime>(
    app: AppHandle<R>,
    payload: DownloadMediaRequest,
) -> crate::Result<DownloadMediaResponse> {
    app.atelier_media().download_universal_mp4(payload)
}

#[command]
pub(crate) async fn convert_video<R: Runtime>(
    app: AppHandle<R>,
    payload: ConvertVideoRequest,
) -> crate::Result<ConvertVideoResponse> {
    app.atelier_media().convert_video(payload)
}

#[command]
pub(crate) async fn update_extractor<R: Runtime>(
    app: AppHandle<R>,
) -> crate::Result<UpdateExtractorResponse> {
    app.atelier_media().update_extractor()
}
