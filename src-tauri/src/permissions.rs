//! WebView2 asks the user the first time a page wants the microphone, and a «Bloquear» stays for good (the voice view then
//! fails with «micrófono bloqueado» and there is no way back in the UI). Zinc's own pages are the only ones that load in the
//! window (CSP: no frames, scripts only from itself), so the microphone is granted to them directly. Every other permission,
//! and every other origin, keeps WebView2's default behaviour.
use tauri::{AppHandle, Manager};

/// Origins of Zinc's own pages: the installed app, plus the dev server only in debug builds (a release build never trusts localhost).
#[cfg(debug_assertions)]
const ORIGINS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://localhost:1420"];
#[cfg(not(debug_assertions))]
const ORIGINS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

/// The origin itself, or the origin followed by a path, query or fragment: never a longer host or userinfo (`…@evil`).
fn own_origin(uri: &str) -> bool {
    ORIGINS.iter().any(|o| uri == *o || uri.strip_prefix(o).is_some_and(|rest| rest.starts_with('/') || rest.starts_with('?') || rest.starts_with('#')))
}

#[cfg(windows)]
pub fn allow_microphone(app: &AppHandle) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW};
    use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
    use windows_core::PWSTR;
    let Some(window) = app.get_webview_window("main") else { return };
    let r = window.with_webview(|wv| unsafe {
        let Ok(core) = wv.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE { return Ok(()); }
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            if own_origin(&take_pwstr(uri)) { args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?; }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_PermissionRequested(&handler, &mut token) { eprintln!("permiso de micrófono: {e}"); }
    });
    if let Err(e) = r { eprintln!("permiso de micrófono: {e}"); }
}

#[cfg(not(windows))]
pub fn allow_microphone(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::own_origin;
    #[test]
    fn only_zincs_own_pages_get_the_microphone() {
        for ok in ["http://tauri.localhost/", "http://tauri.localhost", "https://tauri.localhost/x", "tauri://localhost/", "http://tauri.localhost?x", "http://tauri.localhost#x"] {
            assert!(own_origin(ok), "{ok}");
        }
        for no in ["https://evil.example/", "http://tauri.localhost.evil.example/", "http://tauri.localhost@evil.example/", "http://localhost:14200/", "https://localhost:1420/", "", "about:blank"] {
            assert!(!own_origin(no), "{no}");
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn dev_server_is_trusted_only_in_debug_builds() {
        assert!(own_origin("http://localhost:1420/index.html"));
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn release_builds_do_not_trust_localhost() {
        assert!(!own_origin("http://localhost:1420/index.html"));
    }
}
