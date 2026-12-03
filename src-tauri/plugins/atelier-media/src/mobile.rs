use serde::de::DeserializeOwned;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::models::*;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.atelierframe.media";

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<AtelierMedia<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "AtelierMediaPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_atelier_media)?;
    Ok(AtelierMedia(handle))
}

pub struct AtelierMedia<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> AtelierMedia<R> {
    pub fn get_engine_status(&self) -> crate::Result<EngineStatusResponse> {
        self.0
            .run_mobile_plugin("getEngineStatus", ())
            .map_err(Into::into)
    }

    pub fn inspect_media(&self, payload: InspectMediaRequest) -> crate::Result<InspectMediaResponse> {
        self.0
            .run_mobile_plugin("inspectMedia", payload)
            .map_err(Into::into)
    }

    pub fn download_universal_mp4(
        &self,
        payload: DownloadMediaRequest,
    ) -> crate::Result<DownloadMediaResponse> {
        self.0
            .run_mobile_plugin("downloadUniversalMp4", payload)
            .map_err(Into::into)
    }

    pub fn convert_video(&self, payload: ConvertVideoRequest) -> crate::Result<ConvertVideoResponse> {
        self.0
            .run_mobile_plugin("convertVideo", payload)
            .map_err(Into::into)
    }

    pub fn update_extractor(&self) -> crate::Result<UpdateExtractorResponse> {
        self.0
            .run_mobile_plugin("updateExtractor", ())
            .map_err(Into::into)
    }

    pub fn save_exported_file(
        &self,
        payload: SaveExportedFileRequest,
    ) -> crate::Result<SaveExportedFileResponse> {
        self.0
            .run_mobile_plugin("saveExportedFile", payload)
            .map_err(Into::into)
    }

    pub fn check_app_permissions(&self) -> crate::Result<AppPermissionsStatus> {
        self.0
            .run_mobile_plugin("checkAppPermissions", ())
            .map_err(Into::into)
    }

    pub fn request_app_permissions(&self) -> crate::Result<AppPermissionsStatus> {
        self.0
            .run_mobile_plugin("requestAppPermissions", ())
            .map_err(Into::into)
    }

    pub fn add_whatsapp_sticker_pack(
        &self,
        payload: AddWhatsAppStickerPackRequest,
    ) -> crate::Result<AddWhatsAppStickerPackResponse> {
        self.0
            .run_mobile_plugin("addWhatsAppStickerPack", payload)
            .map_err(Into::into)
    }
}

