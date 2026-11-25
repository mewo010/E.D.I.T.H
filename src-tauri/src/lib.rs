//! E.D.I.T.H. desktop shell.
//!
//! The React client is served by the local E.D.I.T.H. server (Express +
//! SQLite + Gemini proxy) on port 3000 so the desktop app shares the exact
//! same API, database and memory as the browser application.
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("E.D.I.T.H. — Even Dead, I'm The Hero");
                #[cfg(not(target_os = "macos"))]
                let _ = window.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start E.D.I.T.H. desktop shell");
}
