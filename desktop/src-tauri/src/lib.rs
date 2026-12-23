// Proxima desktop shell. Native file dialogs and scoped file access live in
// tauri-plugin-dialog and tauri-plugin-fs. Backend calls use tauri-plugin-http
// so requests reach the Proxima backend on your LAN without webview CORS limits.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .run(tauri::generate_context!())
        .expect("error while running Proxima");
}
