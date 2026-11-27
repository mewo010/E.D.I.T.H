//! Optional "start E.D.I.T.H. with Windows" support.
//!
//! This writes a single, visible, user-owned value under
//! `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. It is not a service,
//! it does not hide itself, and removing the value (or the in-app toggle)
//! stops it completely. Non-Windows hosts report `supported: false` rather
//! than pretending the switch works.
use std::process::Command;

use serde::Serialize;

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const VALUE_NAME: &str = "E.D.I.T.H.";

#[derive(Serialize, Clone)]
pub struct StartupState {
    pub supported: bool,
    pub enabled: bool,
    /// Human-readable command that would start the app at sign-in.
    pub command: String,
}

fn reg(args: &[&str]) -> bool {
    Command::new("reg")
        .args(args)
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn current_command() -> String {
    std::env::current_exe()
        .map(|path| format!("\"{}\"", path.display()))
        .unwrap_or_default()
}

pub fn read_state() -> StartupState {
    if !cfg!(windows) {
        return StartupState {
            supported: false,
            enabled: false,
            command: String::new(),
        };
    }
    let enabled = reg(&["query", RUN_KEY, "/v", VALUE_NAME]);
    StartupState {
        supported: true,
        enabled,
        command: current_command(),
    }
}

#[tauri::command]
pub fn startup_status() -> StartupState {
    read_state()
}

#[tauri::command]
pub fn startup_set(enabled: bool) -> Result<StartupState, String> {
    if !cfg!(windows) {
        return Err("Automatic startup is a Windows feature; this build is running elsewhere.".into());
    }
    let exe = std::env::current_exe()
        .map_err(|error| format!("Could not locate the E.D.I.T.H. executable: {error}"))?;
    let value = format!("\"{}\"", exe.display());

    let ok = if enabled {
        reg(&[
            "add",
            RUN_KEY,
            "/v",
            VALUE_NAME,
            "/t",
            "REG_SZ",
            "/d",
            &value,
            "/f",
        ])
    } else {
        // Deleting a value that does not exist returns non-zero; treat the
        // resulting state as the source of truth instead of the exit code.
        reg(&["delete", RUN_KEY, "/v", VALUE_NAME, "/f"]) || true
    };
    let _ = ok;

    let state = read_state();
    if state.enabled == enabled {
        Ok(state)
    } else if enabled {
        Err("Windows refused to add the startup entry. Check your permissions.".into())
    } else {
        Err("The startup entry could not be removed. Delete the E.D.I.T.H. value in Task Manager → Startup.".into())
    }
}
