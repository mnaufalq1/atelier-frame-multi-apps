use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::AtelierMedia;
#[cfg(mobile)]
use mobile::AtelierMedia;

pub trait AtelierMediaExt<R: Runtime> {
    fn atelier_media(&self) -> &AtelierMedia<R>;
}

impl<R: Runtime, T: Manager<R>> AtelierMediaExt<R> for T {
    fn atelier_media(&self) -> &AtelierMedia<R> {
        self.state::<AtelierMedia<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("atelier-media")
        .invoke_handler(tauri::generate_handler![
            commands::get_engine_status,
            commands::inspect_media,
            commands::download_universal_mp4,
            commands::convert_video,
            commands::update_extractor,
        ])
        .setup(|app, api| {
            #[cfg(mobile)]
            let atelier_media = mobile::init(app, api)?;
            #[cfg(desktop)]
            let atelier_media = desktop::init(app, api)?;
            app.manage(atelier_media);
            Ok(())
        })
        .build()
}
