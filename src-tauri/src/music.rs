//! Music card: a Spicetify extension inside Spotify reports what is playing to a tiny HTTP server that listens
//! ONLY on 127.0.0.1, and picks up play/pause/next/previous from the reply. Every request needs the `x-zinc-token`
//! header (random, stored in the data folder, written into the extension on install) and a loopback `Host`.
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

pub const PORT: u16 = 47831;
const EXTENSION: &str = include_str!("../resources/zinc.js");
const MAX_BODY: usize = 8 * 1024;
const MAX_CONNS: usize = 16;
const CONN_DEADLINE: Duration = Duration::from_secs(5);
static ACTIVE: AtomicUsize = AtomicUsize::new(0);

/// Counts one live connection; dropping it (even on a panic) gives the slot back.
struct Slot;
impl Slot {
    fn take() -> Option<Slot> {
        if ACTIVE.fetch_add(1, Ordering::SeqCst) >= MAX_CONNS { ACTIVE.fetch_sub(1, Ordering::SeqCst); None } else { Some(Slot) }
    }
}
impl Drop for Slot { fn drop(&mut self) { ACTIVE.fetch_sub(1, Ordering::SeqCst); } }

pub struct Music {
    token: String,
    track: Mutex<Option<(Value, Instant)>>,
    cmd: Mutex<Option<&'static str>>,
    /// Why the card cannot work (port taken, token not saved); shown instead of «no conectado».
    problem: Mutex<Option<String>>,
}

fn new_token() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| format!("sin aleatoriedad del sistema: {e}"))?;
    Ok(hex::encode(b))
}

fn token_file(data_dir: &Path) -> PathBuf { data_dir.join("music.token") }

fn valid_token(t: &str) -> bool { t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()) }

/// Reads the saved token; if there is none (or it is damaged) makes one and saves it. A token that could not be saved is an error:
/// the extension would keep an old one, so it must not change silently.
fn load_token(data_dir: &Path) -> Result<String, String> {
    if let Ok(t) = std::fs::read_to_string(token_file(data_dir)) {
        if valid_token(t.trim()) { return Ok(t.trim().to_string()); }
    }
    let t = new_token()?;
    std::fs::write(token_file(data_dir), &t).map_err(|e| format!("No se pudo guardar el token de música: {e}"))?;
    Ok(t)
}

/// Compares without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

struct Req { method: String, path: String, headers: Vec<(String, String)>, body: String }

impl Req {
    fn header(&self, name: &str) -> &str { self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str()).unwrap_or("") }
}

fn parse(head: &str, body: &[u8]) -> Option<Req> {
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, path) = (first.next()?.to_string(), first.next()?.to_string());
    let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
    Some(Req { method, path, headers, body: String::from_utf8_lossy(body).into_owned() })
}

/// Pure request handler: (status, JSON body).
fn handle(req: &Req, m: &Music) -> (u16, String) {
    let host_ok = [format!("127.0.0.1:{PORT}"), format!("localhost:{PORT}")].iter().any(|h| req.header("host").eq_ignore_ascii_case(h));
    if !host_ok { return (403, r#"{"error":"host"}"#.into()); }
    if req.method == "OPTIONS" { return (204, String::new()); }
    if req.method != "POST" || req.path != "/state" { return (404, r#"{"error":"no"}"#.into()); }
    if !same(req.header("x-zinc-token"), &m.token) { return (401, r#"{"error":"token"}"#.into()); }
    let Ok(v) = serde_json::from_str::<Value>(&req.body) else { return (400, r#"{"error":"json"}"#.into()) };
    let s = |k: &str| v[k].as_str().unwrap_or("").chars().take(200).collect::<String>();
    *m.track.lock().unwrap() = Some((json!({ "title": s("title"), "artist": s("artist"), "playing": v["playing"].as_bool().unwrap_or(false) }), Instant::now()));
    let cmd = m.cmd.lock().unwrap().take();
    (200, json!({ "cmd": cmd }).to_string())
}

fn serve(mut s: TcpStream, m: &Music) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
    let deadline = Instant::now() + CONN_DEADLINE;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break i; }
        if buf.len() > MAX_BODY || Instant::now() > deadline { return; }
        match s.read(&mut chunk) { Ok(0) | Err(_) => return, Ok(n) => buf.extend_from_slice(&chunk[..n]) }
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let mut body = buf[end + 4..].to_vec();
    let want = head.to_lowercase().split("content-length:").nth(1).and_then(|r| r.lines().next()).and_then(|n| n.trim().parse::<usize>().ok()).unwrap_or(0);
    if want > MAX_BODY { return; }
    while body.len() < want {
        if Instant::now() > deadline { return; }
        match s.read(&mut chunk) { Ok(0) | Err(_) => return, Ok(n) => body.extend_from_slice(&chunk[..n]) }
    }
    let Some(req) = parse(&head, &body) else { return };
    let (status, out) = handle(&req, m);
    let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: content-type, x-zinc-token\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\n\r\n{out}", out.len());
}

/// Binds 127.0.0.1 only. If the port is taken or the token cannot be saved, the card says why.
pub fn start(app: &AppHandle, data_dir: &Path) {
    let (token, mut problem) = match load_token(data_dir) { Ok(t) => (t, None), Err(e) => (String::new(), Some(e)) };
    let m = Arc::new(Music { token, track: Mutex::new(None), cmd: Mutex::new(None), problem: Mutex::new(None) });
    if problem.is_none() {
        match TcpListener::bind(("127.0.0.1", PORT)) {
            Ok(l) => {
                let m = m.clone();
                std::thread::spawn(move || {
                    for s in l.incoming().flatten() {
                        let Some(slot) = Slot::take() else { continue }; // too many: drop it
                        let m = m.clone();
                        // A failed spawn only loses this connection (the slot is released when the closure is dropped).
                        let _ = std::thread::Builder::new().spawn(move || { let _slot = slot; serve(s, &m); });
                    }
                });
            }
            Err(_) => problem = Some(format!("Puerto {PORT} ocupado")),
        }
    }
    *m.problem.lock().unwrap() = problem;
    app.manage(MusicHandle(m));
}

pub struct MusicHandle(Arc<Music>);

#[tauri::command]
pub fn music_state(m: State<MusicHandle>) -> Value {
    if let Some(p) = &*m.0.problem.lock().unwrap() { return json!({ "connected": false, "problem": p }); }
    match &*m.0.track.lock().unwrap() {
        Some((t, at)) if at.elapsed() < Duration::from_secs(8) => json!({ "connected": true, "track": t }),
        _ => json!({ "connected": false }),
    }
}

#[tauri::command]
pub fn music_command(m: State<MusicHandle>, cmd: String) -> Result<(), String> {
    let c = ["playpause", "next", "previous"].into_iter().find(|c| *c == cmd).ok_or("orden no válida")?;
    *m.0.cmd.lock().unwrap() = Some(c);
    Ok(())
}

fn spicetify_exe() -> PathBuf {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_default().join("spicetify").join("spicetify.exe");
    if local.exists() { local } else { PathBuf::from("spicetify") }
}

/// Writes zinc.js (with port and token) into Spicetify's Extensions folder, enables it and applies, which
/// RESTARTS Spotify. Only called after the user confirms in Configuración. Spicetify is checked first so nothing is written without it.
#[tauri::command]
pub async fn music_install(m: State<'_, MusicHandle>) -> Result<String, String> {
    if m.0.token.is_empty() { return Err(m.0.problem.lock().unwrap().clone().unwrap_or_else(|| "Sin token de música".into())); }
    let exe = spicetify_exe();
    let ext = EXTENSION.replace("__ZINC_PORT__", &PORT.to_string()).replace("__ZINC_TOKEN__", &m.0.token);
    let dir = std::env::var_os("APPDATA").map(PathBuf::from).ok_or("sin APPDATA")?.join("spicetify").join("Extensions");
    tauri::async_runtime::spawn_blocking(move || {
        let run = |args: &[&str], secs: u64| {
            let mut c = Command::new(&exe);
            c.args(args);
            crate::proc::run_limited(c, Duration::from_secs(secs)).map_err(|e| format!("Spicetify: {e}"))
        };
        if !run(&["--version"], 20)?.status.success() { return Err("No encuentro Spicetify; instálalo primero".to_string()); }
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(dir.join("zinc.js"), ext).map_err(|e| e.to_string())?;
        for (args, secs) in [(&["config", "extensions", "zinc.js"][..], 30), (&["apply"][..], 120)] {
            let o = run(args, secs)?;
            if !o.status.success() { return Err(failure(&o)); }
        }
        Ok("Extensión instalada y Spotify reiniciado por Spicetify.".to_string())
    }).await.map_err(|e| e.to_string())?
}

/// Error text of a failed Spicetify run: stderr, else stdout, with a hint when it never made its backup.
fn failure(o: &std::process::Output) -> String {
    let (e, out) = (String::from_utf8_lossy(&o.stderr), String::from_utf8_lossy(&o.stdout));
    let text = if e.trim().is_empty() { out.trim().to_string() } else { e.trim().to_string() };
    if text.to_lowercase().contains("backup") { format!("{text}\nPrueba antes «spicetify backup apply» en una terminal.") } else { text }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn music() -> Music { Music { token: "t".repeat(64), track: Mutex::new(None), cmd: Mutex::new(None), problem: Mutex::new(None) } }
    fn post(token: &str, host: &str, body: &str) -> Req {
        parse(&format!("POST /state HTTP/1.1\r\nHost: {host}\r\nx-zinc-token: {token}"), body.as_bytes()).unwrap()
    }

    #[test]
    fn needs_token_and_loopback_host() {
        let m = music();
        let ok_host = format!("127.0.0.1:{PORT}");
        assert_eq!(handle(&post("mal", &ok_host, "{}"), &m).0, 401);
        assert_eq!(handle(&post(&"t".repeat(64), "evil.com", "{}"), &m).0, 403);
        assert_eq!(handle(&post(&"t".repeat(64), &ok_host, "no json"), &m).0, 400);
    }

    #[test]
    fn stores_the_track_and_hands_over_one_command() {
        let m = music();
        *m.cmd.lock().unwrap() = Some("next");
        let r = post(&"t".repeat(64), &format!("localhost:{PORT}"), r#"{"title":"A","artist":"B","playing":true}"#);
        assert_eq!(handle(&r, &m), (200, r#"{"cmd":"next"}"#.to_string()));
        assert_eq!(handle(&r, &m).1, r#"{"cmd":null}"#);
        assert_eq!(m.track.lock().unwrap().as_ref().unwrap().0["title"], "A");
    }

    #[test]
    fn tokens_are_random_hex_and_damaged_files_are_replaced() {
        assert!(valid_token(&new_token().unwrap()));
        assert_ne!(new_token().unwrap(), new_token().unwrap());
        let d = std::env::temp_dir().join(format!("zinc-music-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(token_file(&d), "no es un token").unwrap();
        let t = load_token(&d).unwrap();
        assert!(valid_token(&t));
        assert_eq!(load_token(&d).unwrap(), t);
        let _ = std::fs::remove_dir_all(&d);
    }
}
