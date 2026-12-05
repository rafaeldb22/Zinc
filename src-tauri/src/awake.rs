//! Keeps Windows from sleeping on inactivity while an AI terminal is working. A terminal counts as working when
//! its process is alive and it printed something recently (Claude, Codex and `gh run watch` redraw while busy;
//! an idle shell or a Claude waiting for the user prints nothing). Closing the lid is NOT covered: that is
//! Windows' own power policy (Opciones de energía), which Zinc never changes.
use crate::pty::Ptys;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// Output newer than this keeps the system awake.
pub const WINDOW_MS: u64 = 5 * 60 * 1000;
const POLL: Duration = Duration::from_secs(5);

pub fn now_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// True when the last output is at most `window` ms old.
pub fn recent(last: u64, now: u64, window: u64) -> bool {
    now.saturating_sub(last) <= window
}

/// Turns "how many sessions are working" into acquire/release edges: acquire on 0 -> n, release on n -> 0.
#[derive(Default)]
pub struct Hold(bool);

impl Hold {
    pub fn sync(&mut self, active: usize, hold: &mut impl FnMut(bool)) {
        let want = active > 0;
        if want != self.0 {
            self.0 = want;
            hold(want);
        }
    }
}

#[cfg(windows)]
mod os {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Power::{PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest};
    use windows_sys::Win32::System::Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0};

    /// A Windows power request (visible in `powercfg /requests`); only the system is kept awake, not the display.
    pub struct Request(HANDLE);

    // SAFETY: a kernel handle may be used from any thread.
    unsafe impl Send for Request {}

    impl Request {
        pub fn new() -> Option<Self> {
            let mut reason: Vec<u16> = "Zinc: la IA está trabajando".encode_utf16().chain(Some(0)).collect();
            let ctx = REASON_CONTEXT { Version: 0, Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING, Reason: REASON_CONTEXT_0 { SimpleReasonString: reason.as_mut_ptr() } };
            // SAFETY: `ctx` and the string it points to outlive the call; Windows copies the reason.
            let h = unsafe { PowerCreateRequest(&ctx) };
            if h.is_null() || h == INVALID_HANDLE_VALUE { None } else { Some(Self(h)) }
        }
        pub fn set(&self, on: bool) -> bool {
            // SAFETY: the handle is valid until `drop`.
            let ok = unsafe { if on { PowerSetRequest(self.0, PowerRequestSystemRequired) } else { PowerClearRequest(self.0, PowerRequestSystemRequired) } };
            ok != 0
        }
    }

    impl Drop for Request {
        fn drop(&mut self) {
            // SAFETY: closing the handle also drops the request.
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(not(windows))]
mod os {
    pub struct Request;
    impl Request {
        pub fn new() -> Option<Self> { Some(Self) }
        pub fn set(&self, _on: bool) -> bool { true }
    }
}

#[derive(Default)]
struct Inner {
    hold: Hold,
    request: Option<os::Request>,
    stopped: bool,
}

pub struct Awake {
    enabled: AtomicBool,
    inner: Mutex<Inner>,
}

impl Default for Awake {
    fn default() -> Self {
        Self { enabled: AtomicBool::new(true), inner: Mutex::default() }
    }
}

impl Awake {
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::Relaxed);
        if !on {
            self.tick(0); // release at once instead of waiting for the next poll
        }
    }

    fn tick(&self, active: usize) {
        let Ok(mut g) = self.inner.lock() else { return };
        let inner = &mut *g;
        let active = if inner.stopped || !self.enabled.load(Ordering::Relaxed) { 0 } else { active };
        let request = &mut inner.request;
        inner.hold.sync(active, &mut |on| {
            if on && request.is_none() {
                *request = os::Request::new();
                if request.is_none() {
                    eprintln!("no se pudo crear la petición de energía: {}", std::io::Error::last_os_error());
                }
            }
            if let Some(r) = request.as_ref() {
                if !r.set(on) {
                    eprintln!("fallo al {} la petición de energía: {}", if on { "activar" } else { "liberar" }, std::io::Error::last_os_error());
                }
            }
        });
    }

    /// Releases the request for good (app exit); later ticks cannot take it again.
    pub fn release(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.stopped = true;
        }
        self.tick(0);
    }
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(POLL);
        let awake = app.state::<Awake>();
        let n = if awake.enabled.load(Ordering::Relaxed) { app.state::<Ptys>().active(now_ms(), WINDOW_MS) } else { 0 };
        awake.tick(n);
    });
}

#[tauri::command]
pub fn set_keep_awake(state: tauri::State<Awake>, on: bool) {
    state.set_enabled(on);
}

/// Opens Windows' Opciones de energía so the user can choose what closing the lid does.
#[tauri::command]
pub fn open_power_options() -> Result<(), String> {
    #[cfg(windows)]
    return std::process::Command::new("control.exe").arg("powercfg.cpl").spawn().map(|_| ()).map_err(|e| e.to_string());
    #[cfg(not(windows))]
    Err("solo disponible en Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn holds_once_per_edge() {
        let mut h = Hold::default();
        let mut calls = vec![];
        for n in [0, 2, 1, 0, 0] {
            h.sync(n, &mut |on| calls.push(on));
        }
        assert_eq!(calls, vec![true, false]);
    }

    #[test]
    fn five_minute_rule() {
        let w = WINDOW_MS;
        assert!(recent(1_000, 1_000 + w, w));
        assert!(!recent(1_000, 1_001 + w, w));
        assert!(recent(5_000, 1_000, w)); // clock never runs backwards, but must not underflow
    }
}
