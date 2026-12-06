//! «Iniciar Ollama»: launches the user's installed `ollama serve` when it is not running, and only when they press the button.
//! The program path is fixed (%LOCALAPPDATA%\Programs\Ollama\ollama.exe), there is no shell, the only argument is `serve`, and
//! the only thing that comes from the interface is a PORT (an integer): the host is always 127.0.0.1.
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const DEFAULT_PORT: u16 = 11434;
static STARTING: AtomicBool = AtomicBool::new(false);

/// Frees the «a start is in progress» flag when dropped, even on an early return.
struct Starting;
impl Drop for Starting { fn drop(&mut self) { STARTING.store(false, Ordering::SeqCst); } }

fn exe() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Programs").join("Ollama").join("ollama.exe");
    p.is_file().then_some(p)
}

/// Port of an `OLLAMA_HOST` value («127.0.0.1:11500», «:11500», «http://host:11500», «0.0.0.0»), if it has a valid one.
fn host_port(v: &str) -> Option<u16> {
    let v = v.trim().trim_start_matches("http://").trim_start_matches("https://").trim_end_matches('/');
    v.rsplit_once(':').and_then(|(_, p)| p.parse::<u16>().ok()).filter(|p| *p != 0)
}

/// Port to use: the one from the configured URL, else the one in `OLLAMA_HOST`, else 11434. The host is always loopback.
fn addr(port: Option<u16>) -> SocketAddr {
    let p = port.filter(|p| *p != 0)
        .or_else(|| std::env::var("OLLAMA_HOST").ok().and_then(|v| host_port(&v)))
        .unwrap_or(DEFAULT_PORT);
    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), p)
}

fn running(a: SocketAddr) -> bool { TcpStream::connect_timeout(&a, Duration::from_millis(400)).is_ok() }

fn wait_for(a: SocketAddr, secs: u64, mut dead: impl FnMut() -> Option<String>) -> Result<(), String> {
    let end = Instant::now() + Duration::from_secs(secs);
    while Instant::now() < end {
        if running(a) { return Ok(()); }
        if let Some(e) = dead() { return Err(e); }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err(format!("Ollama no respondió en {secs} s"))
}

#[tauri::command]
pub async fn ollama_status(port: Option<u16>) -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(move || serde_json::json!({ "installed": exe().is_some(), "running": running(addr(port)) }))
        .await.unwrap_or_default()
}

/// Starts `ollama serve` (if installed and not already answering) and waits up to 25 s for the port. Two presses at once launch one process.
#[tauri::command]
pub async fn ollama_start(port: Option<u16>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let a = addr(port);
        if running(a) { return Ok(()); }
        // Checked before the «already starting» flag so that nobody waits 25 s for something that cannot start.
        let exe = exe().ok_or("Ollama no está instalado en esta ruta: %LOCALAPPDATA%\\Programs\\Ollama. Instálalo desde ollama.com.")?;
        // Someone else is already starting it: wait for the port, and stop waiting as soon as that start has ended without success.
        if STARTING.swap(true, Ordering::SeqCst) { return wait_for(a, 25, || (!STARTING.load(Ordering::SeqCst)).then(|| "No se pudo iniciar Ollama".to_string())); }
        let _starting = Starting;
        let mut c = Command::new(exe);
        c.arg("serve").env("OLLAMA_HOST", a.to_string()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // CREATE_NO_WINDOW
        let mut child = c.spawn().map_err(|e| format!("No se pudo iniciar Ollama: {e}"))?;
        wait_for(a, 25, || child.try_wait().ok().flatten().map(|s| format!("Ollama se cerró nada más arrancar ({s})")))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn running_follows_a_real_listener() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let a = l.local_addr().unwrap();
        assert!(running(a));
        assert!(wait_for(a, 1, || None).is_ok()); // already up: returns at once
        drop(l);
        assert!(!running(a));
    }

    #[test]
    fn waiting_gives_up_and_reports_a_dead_process() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let a = l.local_addr().unwrap(); drop(l);
        assert_eq!(wait_for(a, 5, || Some("murió".into())).unwrap_err(), "murió");
    }

    #[test]
    fn ports_come_from_the_url_or_ollama_host_and_the_host_is_always_loopback() {
        assert_eq!(host_port("127.0.0.1:11500"), Some(11500));
        assert_eq!(host_port(":11500"), Some(11500));
        assert_eq!(host_port("http://0.0.0.0:8080/"), Some(8080));
        assert_eq!(host_port("0.0.0.0"), None);
        assert_eq!(host_port("host:0"), None);
        assert_eq!(host_port("host:99999"), None);
        assert_eq!(addr(Some(8080)), "127.0.0.1:8080".parse().unwrap());
        assert_eq!(addr(Some(0)).ip(), IpAddr::V4(Ipv4Addr::LOCALHOST));
    }
}
