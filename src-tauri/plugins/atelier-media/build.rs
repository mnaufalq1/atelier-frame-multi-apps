const COMMANDS: &[&str] = &[
    "get_engine_status",
    "inspect_media",
    "download_universal_mp4",
    "convert_video",
    "update_extractor",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
