// Only the installer build can fetch a release. The webview supplies neither URLs nor bytes.
#[cfg(feature = "installed")]
use std::sync::Mutex;
#[cfg(feature = "installed")]
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(feature = "installed")]
enum Stage {
    Idle,
    Offered(Update),
    Verified(Update, Vec<u8>),
}
#[cfg(feature = "installed")]
static STAGE: Mutex<Stage> = Mutex::new(Stage::Idle);

#[cfg(feature = "installed")]
fn key() -> Option<String> {
    #[cfg(all(debug_assertions, feature = "rehearsal"))]
    return std::env::var("FOLIETTE_TEST_PUBLIC").ok();
    #[cfg(not(all(debug_assertions, feature = "rehearsal")))]
    option_env!("FOLIETTE_UPDATE_PUBLIC_KEY")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

#[tauri::command]
pub fn update_enabled() -> bool {
    #[cfg(feature = "installed")]
    return key().is_some();
    #[cfg(not(feature = "installed"))]
    false
}

#[cfg(feature = "installed")]
fn endpoint() -> String {
    #[cfg(all(debug_assertions, feature = "rehearsal"))]
    return format!(
        "http://127.0.0.1:{}/latest.json",
        std::env::var("FOLIETTE_TEST_PORT")
            .ok()
            .and_then(|p| p.parse::<u16>().ok())
            .unwrap_or(0)
    );
    #[cfg(not(all(debug_assertions, feature = "rehearsal")))]
    "https://github.com/cyberforger/foliette/releases/latest/download/latest.json".into()
}

#[cfg(feature = "installed")]
fn allowed(url: &tauri::Url) -> bool {
    #[cfg(all(debug_assertions, feature = "rehearsal"))]
    return url.origin() == tauri::Url::parse(&endpoint()).unwrap().origin();
    #[cfg(not(all(debug_assertions, feature = "rehearsal")))]
    {
        url.as_str()
            .starts_with("https://github.com/cyberforger/foliette/releases/download/")
            && url.path().ends_with(".exe")
    }
}

#[cfg(feature = "installed")]
fn only_window() -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::*,
    };
    // Each detached window is a separate process. Refuse to restart if unsure.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut p: PROCESSENTRY32W = std::mem::zeroed();
        p.dwSize = std::mem::size_of_val(&p) as u32;
        let mut ok = Process32FirstW(snapshot, &mut p) != 0;
        while ok {
            let len = p
                .szExeFile
                .iter()
                .position(|x| *x == 0)
                .unwrap_or(p.szExeFile.len());
            if p.th32ProcessID != std::process::id()
                && String::from_utf16_lossy(&p.szExeFile[..len])
                    .eq_ignore_ascii_case("foliette.exe")
            {
                ok = false;
                break;
            }
            if Process32NextW(snapshot, &mut p) == 0 {
                ok = windows_sys::Win32::Foundation::GetLastError()
                    == windows_sys::Win32::Foundation::ERROR_NO_MORE_FILES;
                break;
            }
        }
        CloseHandle(snapshot);
        ok
    }
}

#[tauri::command]
pub async fn manual_update(
    app: tauri::AppHandle,
    action: String,
) -> Result<serde_json::Value, String> {
    #[cfg(not(feature = "installed"))]
    {
        let _ = (app, action);
        Err("disabled".into())
    }
    #[cfg(feature = "installed")]
    {
        use serde_json::json;
        let public = key().ok_or("disabled")?;
        let lock = || STAGE.lock().map_err(|_| "busy");
        match action.as_str() {
            "status" => Ok(match &*lock()? {
                Stage::Idle => json!(null),
                Stage::Offered(u) => json!([u.version, u.body, false]),
                Stage::Verified(u, _) => json!([u.version, u.body, true]),
            }),
            "check" => {
                let updater = app
                    .updater_builder()
                    .pubkey(public)
                    .endpoints(vec![endpoint().parse().map_err(|_| "url")?])
                    .map_err(|_| "url")?
                    .timeout(std::time::Duration::from_secs(30))
                    .build()
                    .map_err(|_| "check")?;
                let Some(mut offer) = updater.check().await.map_err(|_| "check")? else {
                    *lock()? = Stage::Idle;
                    return Ok(json!(null));
                };
                if !allowed(&offer.download_url) {
                    return Err("url".into());
                }
                offer.timeout = Some(std::time::Duration::from_secs(300));
                let info = json!([offer.version, offer.body, false]);
                *lock()? = Stage::Offered(offer);
                Ok(info)
            }
            "download" => {
                let offer = match &*lock()? {
                    Stage::Offered(u) => u.clone(),
                    _ => return Err("check".into()),
                };
                let bytes = offer
                    .download(|_, _| {}, || {})
                    .await
                    .map_err(|_| "download")?;
                let info = json!([offer.version, offer.body, true]);
                let mut state = lock()?;
                if !matches!(&*state,Stage::Offered(u) if u.version==offer.version && u.signature==offer.signature)
                {
                    return Err("changed".into());
                }
                *state = Stage::Verified(offer, bytes);
                Ok(info)
            }
            "install" => {
                if !only_window() {
                    return Err("windows".into());
                }
                let state = lock()?;
                let Stage::Verified(offer, bytes) = &*state else {
                    return Err("download".into());
                };
                if cfg!(all(debug_assertions, feature = "rehearsal")) {
                    return Err("rehearsal".into());
                }
                offer.install(bytes).map_err(|_| "install")?;
                Ok(json!(null))
            }
            _ => Err("unknown".into()),
        }
    }
}
