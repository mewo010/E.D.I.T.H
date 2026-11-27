//! E.D.I.T.H. desktop shell.
//!
//! The window is a React client served by the E.D.I.T.H. server. In a packaged
//! build that server is a Tauri **sidecar**: a self-contained executable that
//! embeds Node.js, the Express API, SQLite and the Gemini proxy, so the
//! installed app runs without Node.js, npm or the source checkout.
//!
//! Lifecycle:
//!   1. resolve the client resources and a writable per-user data directory,
//!   2. spawn the sidecar, wait for `GET /healthz` to answer,
//!   3. navigate the hidden window to it and show the window,
//!   4. supervise the process (bounded automatic restarts on crashes),
//!   5. kill it when the application exits.
//!
//! `tauri dev` keeps using the Vite/Express dev server from beforeDevCommand,
//! so the sidecar is only spawned by release builds.
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, RunEvent, Url};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

mod desktop;
mod startup;

const APP_ORIGIN: &str = "http://127.0.0.1:3000";
const HEALTH_ADDRESS: &str = "127.0.0.1:3000";
const SIDECAR_NAME: &str = "edith-server";
const MAX_RESTARTS: u32 = 3;

#[derive(Default)]
struct SidecarState {
    child: Mutex<Option<CommandChild>>,
    stopping: AtomicBool,
}

fn log_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("edith-server.log"))
}

fn log_line(app: &AppHandle, source: &str, message: &str) {
    let line = format!("[{}] [{}] {}\n", now_seconds(), source, message.trim_end());
    eprintln!("{line}");
    if let Some(path) = log_path(app) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

fn now_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Spawn the bundled server with installation-independent configuration.
fn spawn_sidecar(
    app: &AppHandle,
) -> Result<(tauri::async_runtime::Receiver<CommandEvent>, CommandChild), String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not resolve the application data directory: {error}"))?;
    fs::create_dir_all(&data_dir)
        .map_err(|error| format!("Could not create {}: {error}", data_dir.display()))?;

    let static_dir = app
        .path()
        .resolve("dist", BaseDirectory::Resource)
        .map_err(|error| format!("Could not resolve the bundled client: {error}"))?;
    if !static_dir.join("index.html").exists() {
        return Err(format!(
            "The bundled client is missing from {}. Reinstall E.D.I.T.H. or rebuild the installer with `npm run desktop:build`.",
            static_dir.display()
        ));
    }

    let command = app
        .shell()
        .sidecar(SIDECAR_NAME)
        .map_err(|error| format!("The bundled server executable was not found: {error}"))?
        .env("NODE_ENV", "production")
        // Bind on all interfaces so a paired phone can reach the server over
        // the home network or Tailscale. Off-machine requests are rejected by
        // the server unless they present a paired device token.
        .env("HOST", "0.0.0.0")
        .env("PORT", "3000")
        .env("EDITH_DATA_DIR", data_dir.to_string_lossy().to_string())
        .env("EDITH_STATIC_DIR", static_dir.to_string_lossy().to_string())
        .env("EDITH_PARENT_PID", std::process::id().to_string());

    command
        .spawn()
        .map_err(|error| format!("Could not start the bundled server: {error}"))
}

/// True when the sidecar answers HTTP on /healthz.
fn server_is_healthy() -> bool {
    let address = match HEALTH_ADDRESS.parse() {
        Ok(address) => address,
        Err(_) => return false,
    };
    let mut stream = match TcpStream::connect_timeout(&address, Duration::from_millis(400)) {
        Ok(stream) => stream,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let request = format!(
        "GET /healthz HTTP/1.1\r\nHost: {HEALTH_ADDRESS}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut buffer = [0u8; 64];
    match stream.read(&mut buffer) {
        Ok(read) => String::from_utf8_lossy(&buffer[..read]).contains("200"),
        Err(_) => false,
    }
}

fn wait_for_server(timeout: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if server_is_healthy() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        #[cfg(not(target_os = "macos"))]
        let _ = window.set_focus();
    }
}

fn navigate_to_app(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(url) = APP_ORIGIN.parse::<Url>() {
            if let Err(error) = window.navigate(url) {
                log_line(app, "shell", &format!("Could not open {APP_ORIGIN}: {error}"));
            }
        }
    }
}

fn report_failure(app: &AppHandle, message: &str) {
    let detail = match log_path(app) {
        Some(path) => format!("{message}\n\nServer log: {}", path.display()),
        None => message.to_string(),
    };
    log_line(app, "error", &detail);
    app.dialog()
        .message(detail)
        .kind(MessageDialogKind::Error)
        .title("E.D.I.T.H. could not start")
        .show(|_| {});
}

/// Watch the sidecar and restart it a bounded number of times if it crashes
/// (for example, if port 3000 was taken right after launch).
fn start_supervisor(app: AppHandle, mut receiver: tauri::async_runtime::Receiver<CommandEvent>) {
    tauri::async_runtime::spawn(async move {
        let mut restarts = 0u32;
        loop {
            while let Some(event) = receiver.recv().await {
                match event {
                    CommandEvent::Stdout(bytes) => {
                        log_line(&app, "server", &String::from_utf8_lossy(&bytes))
                    }
                    CommandEvent::Stderr(bytes) => {
                        log_line(&app, "server", &String::from_utf8_lossy(&bytes))
                    }
                    CommandEvent::Terminated(payload) => {
                        log_line(
                            &app,
                            "supervisor",
                            &format!("server exited (code {:?})", payload.code),
                        );
                        break;
                    }
                    _ => {}
                }
            }

            if app.state::<SidecarState>().stopping.load(Ordering::SeqCst) {
                break;
            }
            *app.state::<SidecarState>().child.lock().unwrap() = None;

            if restarts >= MAX_RESTARTS {
                report_failure(
                    &app,
                    &format!(
                        "The bundled server stopped {MAX_RESTARTS} times and will not be restarted automatically. Another program may already be using port 3000."
                    ),
                );
                break;
            }
            restarts += 1;
            log_line(
                &app,
                "supervisor",
                &format!("restarting server (attempt {restarts}/{MAX_RESTARTS})"),
            );
            std::thread::sleep(Duration::from_secs(2));

            match spawn_sidecar(&app) {
                Ok((new_receiver, child)) => {
                    *app.state::<SidecarState>().child.lock().unwrap() = Some(child);
                    receiver = new_receiver;
                    if wait_for_server(Duration::from_secs(20)) {
                        // Reconnect the window to the restarted server.
                        navigate_to_app(&app);
                    } else {
                        log_line(&app, "supervisor", "server did not answer after a restart");
                    }
                }
                Err(message) => {
                    report_failure(&app, &message);
                    break;
                }
            }
        }
    });
}

fn stop_sidecar(app: &AppHandle) {
    // Take the child inside the state borrow: the guard is dropped before we
    // log and kill, which keeps the borrow checker happy.
    let child = app.try_state::<SidecarState>().and_then(|state| {
        state.stopping.store(true, Ordering::SeqCst);
        state.child.lock().unwrap().take()
    });

    if let Some(child) = child {
        log_line(app, "shell", "stopping bundled server");
        let _ = child.kill();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            desktop::desktop_execute,
            desktop::desktop_info,
            startup::startup_status,
            startup::startup_set
        ])
        .setup(|app| {
            let handle = app.handle().clone();

            // In development the server comes from `beforeDevCommand`.
            if cfg!(debug_assertions) {
                show_window(&handle);
                return Ok(());
            }

            app.manage(SidecarState::default());

            match spawn_sidecar(&handle) {
                Ok((receiver, child)) => {
                    *handle.state::<SidecarState>().child.lock().unwrap() = Some(child);
                    let ready = wait_for_server(Duration::from_secs(30));
                    if ready {
                        navigate_to_app(&handle);
                        show_window(&handle);
                    } else {
                        show_window(&handle);
                        report_failure(
                            &handle,
                            "The bundled server did not become ready within 30 seconds. Its log is below.",
                        );
                    }
                    start_supervisor(handle, receiver);
                }
                Err(message) => {
                    show_window(&handle);
                    report_failure(&handle, &message);
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the E.D.I.T.H. desktop shell");

    app.run(|handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            stop_sidecar(handle);
        }
    });
}
