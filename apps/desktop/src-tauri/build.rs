fn main() {
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "desktop_info",
            "open_external",
            "pick_save_path",
            "write_download_chunk",
            "desktop_quit",
        ]),
    );
    tauri_build::try_build(attributes).expect("error al generar permisos de Nexo");
}
