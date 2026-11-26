//! Native Windows automation for E.D.I.T.H.
//!
//! One command, `desktop_execute`, dispatches a fixed set of typed operations.
//! There is deliberately no shell, no `Command`, and no arbitrary argument
//! passthrough: each op validates its own arguments and calls a documented
//! Win32 API. The React window talks to this layer through Tauri IPC; the Node
//! server reaches it through the window's authenticated channel, so the model
//! can never address the operating system directly.
//!
//! Everything here is `cfg(windows)`. On other targets the same commands exist
//! and answer with a clear "Windows only" error, which keeps `cargo check`
//! meaningful on the development machine.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};

/// Sticky kill switch. Set by the interface's emergency stop; every operation
/// except clearing it is refused while engaged.
static EMERGENCY_STOP: AtomicBool = AtomicBool::new(false);

pub fn emergency_stopped() -> bool {
    EMERGENCY_STOP.load(Ordering::SeqCst)
}

#[tauri::command]
pub async fn desktop_execute<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    op: String,
    args: Option<Value>,
) -> Result<Value, String> {
    // Only the application's own window may drive the desktop.
    if window.label() != "main" {
        return Err("This window is not authorised to control the desktop.".into());
    }
    if op.len() > 64 {
        return Err("Unknown desktop operation.".into());
    }
    if !matches!(op.as_str(), "system.emergency-stop" | "system.clear-emergency-stop") && emergency_stopped() {
        return Err("Emergency stop is engaged. Clear it before running desktop operations.".into());
    }
    let args = args.unwrap_or_else(|| json!({}));
    if !args.is_object() {
        return Err("Desktop arguments must be an object.".into());
    }
    if op == "system.emergency-stop" {
        EMERGENCY_STOP.store(true, Ordering::SeqCst);
        return Ok(json!({ "stopped": true }));
    }
    if op == "system.clear-emergency-stop" {
        EMERGENCY_STOP.store(false, Ordering::SeqCst);
        return Ok(json!({ "stopped": false }));
    }
    imp::execute(&op, &args)
}

#[tauri::command]
pub async fn desktop_info<R: tauri::Runtime>(window: tauri::WebviewWindow<R>) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("This window is not authorised to inspect the desktop.".into());
    }
    Ok(json!({
        "platform": std::env::consts::OS,
        "version": env!("CARGO_PKG_VERSION"),
        "emergencyStopped": emergency_stopped(),
        "capabilities": imp::capabilities(),
    }))
}

#[cfg(windows)]
mod imp {
    use super::emergency_stopped;
    use serde_json::{json, Value};
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::{Path, PathBuf};

    type Handle = isize;
    type Hwnd = isize;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels: i32,
        bi_y_pels: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct BitmapInfo {
        header: BitmapInfoHeader,
        colors: [u32; 3],
    }

    #[repr(C)]
    struct ProcessMemoryCounters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(callback: unsafe extern "system" fn(Hwnd, isize) -> i32, lparam: isize) -> i32;
        fn GetWindowTextW(hwnd: Hwnd, buffer: *mut u16, max_count: i32) -> i32;
        fn IsWindowVisible(hwnd: Hwnd) -> i32;
        fn IsIconic(hwnd: Hwnd) -> i32;
        fn IsZoomed(hwnd: Hwnd) -> i32;
        fn GetWindowRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
        fn GetWindowThreadProcessId(hwnd: Hwnd, pid: *mut u32) -> u32;
        fn ShowWindow(hwnd: Hwnd, command: i32) -> i32;
        fn SetForegroundWindow(hwnd: Hwnd) -> i32;
        fn BringWindowToTop(hwnd: Hwnd) -> i32;
        fn SetWindowPos(hwnd: Hwnd, after: Hwnd, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
        fn PostMessageW(hwnd: Hwnd, msg: u32, wparam: usize, lparam: isize) -> i32;
        fn OpenClipboard(hwnd: Hwnd) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(format: u32) -> Handle;
        fn SetClipboardData(format: u32, mem: Handle) -> Handle;
        fn GetDC(hwnd: Hwnd) -> Handle;
        fn ReleaseDC(hwnd: Hwnd, dc: Handle) -> i32;
        fn GetSystemMetrics(index: i32) -> i32;
        fn keybd_event(vk: u8, scan: u8, flags: u32, extra: usize);
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalFree(mem: Handle) -> Handle;
        fn GlobalLock(mem: Handle) -> *mut u16;
        fn GlobalUnlock(mem: Handle) -> i32;
        fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
        fn QueryFullProcessImageNameW(handle: Handle, flags: u32, buffer: *mut u16, size: *mut u32) -> i32;
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
        fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry32W) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(dc: Handle) -> Handle;
        fn CreateCompatibleBitmap(dc: Handle, width: i32, height: i32) -> Handle;
        fn SelectObject(dc: Handle, obj: Handle) -> Handle;
        fn BitBlt(dst: Handle, x: i32, y: i32, w: i32, h: i32, src: Handle, sx: i32, sy: i32, rop: u32) -> i32;
        fn GetDIBits(
            dc: Handle,
            bitmap: Handle,
            start: u32,
            lines: u32,
            bits: *mut u8,
            info: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
        fn DeleteObject(obj: Handle) -> i32;
        fn DeleteDC(dc: Handle) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: Hwnd,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show: i32,
        ) -> Handle;
    }

    #[link(name = "psapi")]
    extern "system" {
        fn GetProcessMemoryInfo(process: Handle, counters: *mut ProcessMemoryCounters, cb: u32) -> i32;
    }

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;
    const SW_HIDE: i32 = 0;
    const SW_MAXIMIZE: i32 = 3;
    const SW_MINIMIZE: i32 = 6;
    const SW_RESTORE: i32 = 9;
    const SW_SHOWNORMAL: i32 = 1;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const WM_CLOSE: u32 = 0x0010;
    const SRCCOPY: u32 = 0x00CC0020;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
    const PROCESS_VM_READ: u32 = 0x0010;
    const TH32CS_SNAPPROCESS: u32 = 0x00000002;
    const SM_XVIRTUALSCREEN: i32 = 76;
    const SM_YVIRTUALSCREEN: i32 = 77;
    const SM_CXVIRTUALSCREEN: i32 = 78;
    const SM_CYVIRTUALSCREEN: i32 = 79;
    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;
    const KEYEVENTF_KEYUP: u32 = 0x0002;

    pub fn capabilities() -> Vec<&'static str> {
        vec![
            "apps",
            "windows",
            "shell",
            "clipboard",
            "screenshot",
            "power",
            "processes",
            "volume",
        ]
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn from_wide(buffer: &[u16]) -> String {
        let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
        OsString::from_wide(&buffer[..end]).to_string_lossy().to_string()
    }

    fn get_string<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
        args.get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| format!("Missing \"{key}\"."))
    }

    fn get_i32(args: &Value, key: &str) -> Option<i32> {
        args.get(key).and_then(Value::as_i64).map(|value| value as i32)
    }

    pub fn execute(op: &str, args: &Value) -> Result<Value, String> {
        if emergency_stopped() {
            return Err("Emergency stop is engaged.".into());
        }
        match op {
            "apps.list" => list_apps().map(|apps| json!({ "apps": apps })),
            "app.launch" => launch_app(get_string(args, "target")?, args.get("name").and_then(Value::as_str)),
            "app.close" => close_app(
                args.get("pid")
                    .and_then(Value::as_u64)
                    .ok_or("Missing process id.")? as u32,
            ),
            "windows.list" => Ok(json!({ "windows": list_windows() })),
            "window.action" => window_action(
                args.get("id").and_then(Value::as_i64).ok_or("Missing window id.")?,
                get_string(args, "action")?,
                args.get("rect"),
            ),
            "clipboard.read" => read_clipboard().map(|text| json!({ "text": text })),
            "clipboard.write" => write_clipboard(get_string(args, "text")?),
            "screenshot.capture" => capture_screen(
                get_string(args, "path")?,
                args.get("monitor").and_then(Value::as_i64).unwrap_or(0),
            ),
            "shell.open" => shell_open(get_string(args, "path")?),
            "system.power" => power_status(),
            "system.processes" => list_processes(),
            "system.volume" => system_volume(get_string(args, "action")?, args.get("steps").and_then(Value::as_i64)),
            other => Err(format!("Unknown desktop operation \"{other}\".")),
        }
    }

    // ── Applications ──────────────────────────────────────────────────────

    fn start_menu_dirs() -> Vec<PathBuf> {
        let mut dirs = Vec::new();
        if let Ok(program_data) = std::env::var("ProgramData") {
            dirs.push(Path::new(&program_data).join("Microsoft\\Windows\\Start Menu\\Programs"));
        }
        if let Ok(app_data) = std::env::var("APPDATA") {
            dirs.push(Path::new(&app_data).join("Microsoft\\Windows\\Start Menu\\Programs"));
        }
        if let Ok(public) = std::env::var("PUBLIC") {
            dirs.push(Path::new(&public).join("Desktop"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            dirs.push(Path::new(&profile).join("Desktop"));
        }
        dirs
    }

    fn collect_shortcuts(dir: &Path, depth: usize, out: &mut Vec<Value>) {
        if depth > 4 || out.len() > 600 {
            return;
        }
        let entries = match std::fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                collect_shortcuts(&path, depth + 1, out);
                continue;
            }
            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase())
                .unwrap_or_default();
            if extension != "lnk" {
                continue;
            }
            let name = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if name.is_empty() || name.to_lowercase().contains("uninstall") {
                continue;
            }
            out.push(json!({
                "name": name,
                "target": path.to_string_lossy(),
                "source": if depth == 0 { "start-menu" } else { "start-menu" },
            }));
        }
    }

    fn list_apps() -> Result<Value, String> {
        let mut apps: Vec<Value> = Vec::new();
        for dir in start_menu_dirs() {
            collect_shortcuts(&dir, 0, &mut apps);
        }
        apps.sort_by(|a, b| {
            a.get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_lowercase()
                .cmp(&b.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase())
        });
        let mut seen = std::collections::HashSet::new();
        apps.retain(|app| {
            let key = app
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_lowercase();
            seen.insert(key)
        });
        Ok(Value::Array(apps))
    }

    fn launch_app(target: &str, name: Option<&str>) -> Result<Value, String> {
        let path = Path::new(target);
        if !path.is_absolute() {
            return Err("Application targets must be absolute paths.".into());
        }
        if !path.exists() {
            return Err(format!("{target} no longer exists."));
        }
        let operation = wide("open");
        let file = wide(target);
        let result = unsafe {
            ShellExecuteW(
                0,
                operation.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if result as usize <= 32 {
            return Err(format!("Windows could not open {}.", path.file_name().and_then(|v| v.to_str()).unwrap_or(target)));
        }
        Ok(json!({
            "launched": true,
            "name": name.unwrap_or_else(|| path.file_name().and_then(|v| v.to_str()).unwrap_or("application")),
        }))
    }

    fn close_app(pid: u32) -> Result<Value, String> {
        let windows = collect_windows();
        let target = windows
            .iter()
            .find(|window| window.pid == pid)
            .ok_or("That process has no visible window to close.")?;
        let posted = unsafe { PostMessageW(target.hwnd, WM_CLOSE, 0, 0) };
        if posted == 0 {
            return Err("Windows refused the close request.".into());
        }
        Ok(json!({ "closed": true, "pid": pid, "title": target.title }))
    }

    fn shell_open(target: &str) -> Result<Value, String> {
        let path = Path::new(target);
        if !path.is_absolute() {
            return Err("Only absolute paths or URLs can be opened.".into());
        }
        let is_url = target.starts_with("https://") || target.starts_with("http://");
        if !is_url && !path.exists() {
            return Err(format!("{target} does not exist."));
        }
        let operation = wide("open");
        let file = wide(target);
        let result = unsafe {
            ShellExecuteW(
                0,
                operation.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if result as usize <= 32 {
            return Err("Windows could not open that item.".into());
        }
        Ok(json!({ "opened": true, "target": target }))
    }

    // ── Windows ───────────────────────────────────────────────────────────

    #[derive(Clone)]
    struct WindowRecord {
        hwnd: Hwnd,
        title: String,
        pid: u32,
        rect: Rect,
        minimized: bool,
        maximized: bool,
    }

    struct EnumAccumulator {
        items: Vec<WindowRecord>,
    }

    unsafe extern "system" fn enum_windows_callback(hwnd: Hwnd, lparam: isize) -> i32 {
        let accumulator = &mut *(lparam as *mut EnumAccumulator);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let length = GetWindowTextW(hwnd, std::ptr::null_mut(), 0);
        if length <= 0 {
            return 1;
        }
        let mut buffer = vec![0u16; length as usize + 1];
        let copied = GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
        if copied <= 0 {
            return 1;
        }
        let title = from_wide(&buffer[..copied as usize]);
        if title.trim().is_empty() {
            return 1;
        }
        let mut rect = Rect { left: 0, top: 0, right: 0, bottom: 0 };
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return 1;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return 1;
        }
        accumulator.items.push(WindowRecord {
            hwnd,
            title,
            pid,
            rect,
            minimized: IsIconic(hwnd) != 0,
            maximized: IsZoomed(hwnd) != 0,
        });
        1
    }

    fn collect_windows() -> Vec<WindowRecord> {
        let mut accumulator = EnumAccumulator { items: Vec::new() };
        unsafe {
            EnumWindows(
                enum_windows_callback,
                &mut accumulator as *mut EnumAccumulator as isize,
            );
        }
        accumulator
            .items
            .into_iter()
            .filter(|window| {
                let exe = process_name(window.pid).to_lowercase();
                exe != "textinputhost.exe" && exe != "shellexperiencehost.exe"
            })
            .collect()
    }

    fn list_windows() -> Value {
        let windows: Vec<Value> = collect_windows()
            .into_iter()
            .map(|window| {
                json!({
                    "id": window.hwnd,
                    "title": window.title,
                    "process": process_name(window.pid),
                    "pid": window.pid,
                    "minimized": window.minimized,
                    "maximized": window.maximized,
                    "rect": {
                        "x": window.rect.left,
                        "y": window.rect.top,
                        "width": (window.rect.right - window.rect.left).max(0),
                        "height": (window.rect.bottom - window.rect.top).max(0),
                    },
                })
            })
            .collect();
        Value::Array(windows)
    }

    fn window_action(id: i64, action: &str, rect: Option<&Value>) -> Result<Value, String> {
        let windows = collect_windows();
        let target = windows
            .iter()
            .find(|window| window.hwnd == id as Hwnd)
            .ok_or("That window is no longer open.")?;
        match action {
            "focus" => unsafe {
                if target.minimized {
                    ShowWindow(target.hwnd, SW_RESTORE);
                }
                BringWindowToTop(target.hwnd);
                SetForegroundWindow(target.hwnd);
            },
            "minimize" => unsafe {
                ShowWindow(target.hwnd, SW_MINIMIZE);
            },
            "maximize" => unsafe {
                ShowWindow(target.hwnd, SW_MAXIMIZE);
            },
            "restore" => unsafe {
                ShowWindow(target.hwnd, SW_RESTORE);
            },
            "move" => {
                let rect = rect.ok_or("Move needs a rectangle.")?;
                let x = rect.get("x").and_then(Value::as_i64).unwrap_or(target.rect.left as i64) as i32;
                let y = rect.get("y").and_then(Value::as_i64).unwrap_or(target.rect.top as i64) as i32;
                let width = rect
                    .get("width")
                    .and_then(Value::as_i64)
                    .unwrap_or((target.rect.right - target.rect.left) as i64)
                    .clamp(200, 10000) as i32;
                let height = rect
                    .get("height")
                    .and_then(Value::as_i64)
                    .unwrap_or((target.rect.bottom - target.rect.top) as i64)
                    .clamp(120, 10000) as i32;
                let ok = unsafe {
                    SetWindowPos(target.hwnd, 0, x, y, width, height, SWP_NOZORDER | SWP_NOACTIVATE)
                };
                if ok == 0 {
                    return Err("Windows refused to move that window.".into());
                }
            }
            other => return Err(format!("Unknown window action \"{other}\".")),
        }
        Ok(json!({ "ok": true, "action": action, "title": target.title }))
    }

    fn process_name(pid: u32) -> String {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle == 0 {
                return String::new();
            }
            let mut buffer = vec![0u16; 1024];
            let mut size = buffer.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut size);
            CloseHandle(handle);
            if ok == 0 {
                return String::new();
            }
            from_wide(&buffer[..size as usize])
                .rsplit('\\')
                .next()
                .unwrap_or("")
                .to_string()
        }
    }

    // ── Clipboard ─────────────────────────────────────────────────────────

    fn read_clipboard() -> Result<String, String> {
        unsafe {
            if OpenClipboard(0) == 0 {
                return Err("The clipboard is busy. Try again.".into());
            }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle == 0 {
                CloseClipboard();
                return Ok(String::new());
            }
            let pointer = GlobalLock(handle);
            if pointer.is_null() {
                CloseClipboard();
                return Err("Could not read clipboard text.".into());
            }
            let mut length = 0usize;
            while *pointer.add(length) != 0 && length < 1_000_000 {
                length += 1;
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(pointer, length));
            GlobalUnlock(handle);
            CloseClipboard();
            Ok(text)
        }
    }

    fn write_clipboard(text: &str) -> Result<Value, String> {
        if text.len() > 400_000 {
            return Err("Clipboard text is too large.".into());
        }
        let units: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let bytes = units.len() * 2;
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if handle == 0 {
                return Err("Could not allocate clipboard memory.".into());
            }
            let pointer = GlobalLock(handle);
            if pointer.is_null() {
                GlobalFree(handle);
                return Err("Could not lock clipboard memory.".into());
            }
            std::ptr::copy_nonoverlapping(units.as_ptr(), pointer, units.len());
            GlobalUnlock(handle);
            if OpenClipboard(0) == 0 {
                GlobalFree(handle);
                return Err("The clipboard is busy. Try again.".into());
            }
            EmptyClipboard();
            if SetClipboardData(CF_UNICODETEXT, handle) == 0 {
                CloseClipboard();
                GlobalFree(handle);
                return Err("Windows refused the clipboard write.".into());
            }
            CloseClipboard();
        }
        Ok(json!({ "written": true, "length": text.chars().count() }))
    }

    // ── Screen capture ────────────────────────────────────────────────────

    fn capture_screen(target: &str, monitor: i64) -> Result<Value, String> {
        let path = Path::new(target);
        if !path.is_absolute() {
            return Err("Screenshot paths must be absolute.".into());
        }
        let lower = target.to_lowercase();
        if !lower.ends_with(".png") {
            return Err("Screenshots are written as .png.".into());
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
        }

        let (x, y, width, height) = unsafe {
            if monitor > 0 {
                (0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN))
            } else {
                (
                    GetSystemMetrics(SM_XVIRTUALSCREEN),
                    GetSystemMetrics(SM_YVIRTUALSCREEN),
                    GetSystemMetrics(SM_CXVIRTUALSCREEN),
                    GetSystemMetrics(SM_CYVIRTUALSCREEN),
                )
            }
        };
        if width <= 0 || height <= 0 {
            return Err("No display is available to capture.".into());
        }

        unsafe {
            let screen = GetDC(0);
            if screen == 0 {
                return Err("Could not access the display.".into());
            }
            let memory = CreateCompatibleDC(screen);
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            if memory == 0 || bitmap == 0 {
                ReleaseDC(0, screen);
                return Err("Could not create a capture surface.".into());
            }
            let previous = SelectObject(memory, bitmap);
            let copied = BitBlt(memory, 0, 0, width, height, screen, x, y, SRCCOPY);
            SelectObject(memory, previous);
            if copied == 0 {
                DeleteObject(bitmap);
                DeleteDC(memory);
                ReleaseDC(0, screen);
                return Err("Windows refused the screen copy.".into());
            }

            let mut info = BitmapInfo {
                header: BitmapInfoHeader {
                    bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                    bi_width: width,
                    bi_height: -height,
                    bi_planes: 1,
                    bi_bit_count: 32,
                    bi_compression: 0,
                    bi_size_image: (width * height * 4) as u32,
                    bi_x_pels: 0,
                    bi_y_pels: 0,
                    bi_clr_used: 0,
                    bi_clr_important: 0,
                },
                colors: [0, 0, 0],
            };
            let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
            let lines = GetDIBits(
                memory,
                bitmap,
                0,
                height as u32,
                pixels.as_mut_ptr(),
                &mut info,
                0,
            );
            DeleteObject(bitmap);
            DeleteDC(memory);
            ReleaseDC(0, screen);
            if lines == 0 {
                return Err("Could not read the captured pixels.".into());
            }

            // BGRA → RGBA for the PNG encoder.
            for chunk in pixels.chunks_exact_mut(4) {
                chunk.swap(0, 2);
                chunk[3] = 255;
            }

            let file = std::fs::File::create(path)
                .map_err(|error| format!("Could not write the screenshot: {error}"))?;
            let writer = std::io::BufWriter::new(file);
            let mut encoder = png::Encoder::new(writer, width as u32, height as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut png_writer = encoder
                .write_header()
                .map_err(|error| format!("Could not encode the screenshot: {error}"))?;
            png_writer
                .write_image_data(&pixels)
                .map_err(|error| format!("Could not encode the screenshot: {error}"))?;
            drop(png_writer);

            Ok(json!({
                "width": width,
                "height": height,
                "path": target,
                "monitor": monitor,
            }))
        }
    }

    // ── System ────────────────────────────────────────────────────────────

    fn power_status() -> Result<Value, String> {
        let mut status = SystemPowerStatus {
            ac_line_status: 255,
            battery_flag: 255,
            battery_life_percent: 255,
            system_status_flag: 0,
            battery_life_time: u32::MAX,
            battery_full_life_time: u32::MAX,
        };
        let ok = unsafe { GetSystemPowerStatus(&mut status) };
        if ok == 0 {
            return Err("Windows could not report power status.".into());
        }
        let present = status.battery_flag != 128 && status.battery_life_percent != 255;
        Ok(json!({
            "present": present,
            "percent": if present { status.battery_life_percent } else { 0 },
            "charging": status.ac_line_status == 1 && present,
            "acConnected": status.ac_line_status == 1,
        }))
    }

    fn list_processes() -> Result<Value, String> {
        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == 0 || snapshot == -1 {
            return Err("Could not enumerate processes.".into());
        }
        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0; 260],
        };
        let mut processes: Vec<(String, u32, usize)> = Vec::new();
        let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) };
        while ok != 0 {
            let name = from_wide(&entry.sz_exe_file);
            let pid = entry.th32_process_id;
            if pid > 4 && !name.is_empty() {
                let working_set = unsafe {
                    let handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
                    if handle == 0 {
                        0
                    } else {
                        let mut counters = ProcessMemoryCounters {
                            cb: std::mem::size_of::<ProcessMemoryCounters>() as u32,
                            page_fault_count: 0,
                            peak_working_set_size: 0,
                            working_set_size: 0,
                            quota_peak_paged_pool_usage: 0,
                            quota_paged_pool_usage: 0,
                            quota_peak_non_paged_pool_usage: 0,
                            quota_non_paged_pool_usage: 0,
                            pagefile_usage: 0,
                            peak_pagefile_usage: 0,
                        };
                        let filled = GetProcessMemoryInfo(
                            handle,
                            &mut counters,
                            std::mem::size_of::<ProcessMemoryCounters>() as u32,
                        );
                        CloseHandle(handle);
                        if filled != 0 {
                            counters.working_set_size
                        } else {
                            0
                        }
                    }
                };
                processes.push((name, pid, working_set));
            }
            entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
            ok = unsafe { Process32NextW(snapshot, &mut entry) };
        }
        unsafe {
            CloseHandle(snapshot);
        }
        let count = processes.len();
        processes.sort_by(|a, b| b.2.cmp(&a.2));
        let top: Vec<Value> = processes
            .into_iter()
            .take(10)
            .map(|(name, pid, bytes)| {
                json!({
                    "name": name,
                    "pid": pid,
                    "memoryMb": (bytes / (1024 * 1024)) as u64,
                })
            })
            .collect();
        Ok(json!({ "count": count, "processes": top }))
    }

    fn system_volume(action: &str, steps: Option<i64>) -> Result<Value, String> {
        let vk = match action {
            "up" => 0xAFu8,
            "down" => 0xAEu8,
            "mute" => 0xADu8,
            other => return Err(format!("Unknown volume action \"{other}\".")),
        };
        let repeats = if action == "mute" {
            1
        } else {
            steps.unwrap_or(2).clamp(1, 10)
        };
        for _ in 0..repeats {
            unsafe {
                keybd_event(vk, 0, 0, 0);
                keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
            }
            std::thread::sleep(std::time::Duration::from_millis(35));
        }
        Ok(json!({ "ok": true, "action": action, "steps": repeats }))
    }

    // Keep the unused constant referenced so linting stays quiet on all targets.
    #[allow(dead_code)]
    const UNUSED_HIDE: i32 = SW_HIDE;
    #[allow(dead_code)]
    fn _unused(args: &Value) -> Option<i32> {
        get_i32(args, "x")
    }
}

#[cfg(not(windows))]
mod imp {
    use serde_json::Value;

    pub fn capabilities() -> Vec<&'static str> {
        Vec::new()
    }

    pub fn execute(op: &str, _args: &Value) -> Result<Value, String> {
        Err(format!(
            "\"{op}\" needs the E.D.I.T.H. Windows desktop app. This build is running on {}.",
            std::env::consts::OS
        ))
    }
}
