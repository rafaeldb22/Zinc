//! Real terminal (ConPTY) for the Terminal view. The shell opens inside the vault, so Claude Code or
//! Codex — run with the user's own subscription — read and write the knowledge base directly.
use crate::files::Paths;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::State;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Session>>,
}

impl Ptys {
    pub fn kill_all(&self) {
        if let Ok(mut m) = self.map.lock() {
            for (_, mut s) in m.drain() {
                let _ = s.child.kill();
            }
        }
    }
}

/// Splits `buf` at the last complete UTF-8 character; the tail waits for the next read.
fn utf8_split(buf: &[u8]) -> usize {
    match std::str::from_utf8(buf) {
        Ok(_) => buf.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => buf.len(), // invalid bytes: send them (lossy) rather than stall
    }
}

#[tauri::command]
pub fn pty_spawn(ptys: State<Ptys>, paths: State<Paths>, cols: u16, rows: u16, cwd: Option<String>, on_data: Channel<String>) -> Result<u32, String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new("powershell.exe");
    // RemoteSigned for this shell only: npm installs CLIs such as Codex as .ps1 shims, which the default
    // Windows policy (Restricted) refuses to run. Downloaded unsigned scripts stay blocked.
    cmd.args(["-NoLogo", "-ExecutionPolicy", "RemoteSigned"]);
    // A repo folder from the GitHub view, otherwise the vault.
    let dir = cwd.map(std::path::PathBuf::from).filter(|d| d.is_absolute() && d.is_dir()).unwrap_or_else(|| paths.vault());
    cmd.cwd(dir);
    cmd.env("TERM", "xterm-256color");
    // Claude Code started in a repo with `--add-dir <vault>` also reads the vault's CLAUDE.md.
    cmd.env("CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD", "1");
    // `claude --settings $env:ZINC_CLAUDE_SETTINGS` (see Terminal.tsx) adds Zinc's status line, which records the
    // plan limits for Home. shortcut: needs Node on PATH; without it Claude just shows no status line in Zinc.
    cmd.env("ZINC_CLAUDE_SETTINGS", claude_settings(&paths.data_dir.join("terminal")).map_err(|e| e.to_string())?);
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let cut = utf8_split(&pending);
                    let text = String::from_utf8_lossy(&pending[..cut]).into_owned();
                    pending.drain(..cut);
                    if on_data.send(text).is_err() {
                        break;
                    }
                }
            }
        }
        let _ = on_data.send("\r\n\x1b[2m[sesión terminada]\x1b[0m\r\n".into());
    });
    let id = ptys.next.fetch_add(1, Ordering::Relaxed);
    ptys.map.lock().map_err(|e| e.to_string())?.insert(id, Session { master: pair.master, writer, child });
    Ok(id)
}

#[tauri::command]
pub fn pty_write(ptys: State<Ptys>, id: u32, data: String) -> Result<(), String> {
    let mut m = ptys.map.lock().map_err(|e| e.to_string())?;
    let s = m.get_mut(&id).ok_or("terminal cerrada")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(ptys: State<Ptys>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let m = ptys.map.lock().map_err(|e| e.to_string())?;
    let s = m.get(&id).ok_or("terminal cerrada")?;
    s.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_kill(ptys: State<Ptys>, id: u32) {
    if let Some(mut s) = ptys.map.lock().ok().and_then(|mut m| m.remove(&id)) {
        let _ = s.child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::utf8_split;

    #[test]
    fn keeps_incomplete_utf8_tail() {
        let s = "añ".as_bytes(); // ñ = 2 bytes
        assert_eq!(utf8_split(s), 3);
        assert_eq!(utf8_split(&s[..2]), 1);
    }
}

/// Models the user's Codex CLI offers, read from the list it caches (`~/.codex/models_cache.json`), so the
/// picker follows Codex without versioned names in Zinc. Hidden models are left out; empty if Codex never ran.
#[tauri::command]
pub fn codex_models(app: tauri::AppHandle) -> Vec<(String, String, String)> {
    use tauri::Manager;
    let Ok(home) = app.path().home_dir() else { return vec![] };
    let Ok(text) = std::fs::read_to_string(home.join(".codex").join("models_cache.json")) else { return vec![] };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    let mut list: Vec<&serde_json::Value> = json["models"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
    list.retain(|m| m["visibility"].as_str() != Some("hide") && m["slug"].is_string());
    list.sort_by_key(|m| m["priority"].as_i64().unwrap_or(i64::MAX));
    let s = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
    list.into_iter().map(|m| (s(&m["slug"]), s(&m["display_name"]), s(&m["description"]))).collect()
}

/// Writes Zinc's Claude Code status line script and a settings file that points to it; returns the settings path.
fn claude_settings(dir: &std::path::Path) -> std::io::Result<String> {
    std::fs::create_dir_all(dir)?;
    let script = dir.join("zinc-statusline.js");
    std::fs::write(&script, include_str!("statusline.js"))?;
    let settings = dir.join("claude-settings.json");
    // Absolute path to node: Claude may run in a cloned repo, and a bare `node` would also be looked up there.
    let node = std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join("node.exe")).find(|f| f.is_file()));
    // Without Node the settings file stays empty, so `--settings` still has a valid file to read.
    let json = match node {
        Some(node) => serde_json::json!({ "statusLine": { "type": "command", "command": format!("\"{}\" \"{}\"", node.display(), script.display()) } }),
        None => serde_json::json!({}),
    };
    std::fs::write(&settings, json.to_string())?;
    Ok(settings.display().to_string())
}

/// Plan limits of the terminal's AIs, read from what they leave on disk (nothing is run): Claude Code's from
/// Zinc's status line, Codex's from the newest `token_count` event in its session logs. Null when unknown.
#[tauri::command]
pub fn ai_limits(app: tauri::AppHandle, paths: State<Paths>) -> serde_json::Value {
    use tauri::Manager;
    let claude = std::fs::read_to_string(paths.data_dir.join("terminal").join("claude-limits.json")).ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
    let codex = app.path().home_dir().ok().and_then(|h| codex_limits(&h.join(".codex").join("sessions")));
    serde_json::json!({ "claude": claude, "codex": codex })
}

fn codex_limits(sessions: &std::path::Path) -> Option<serde_json::Value> {
    fn walk(d: &std::path::Path, out: &mut Vec<(std::time::SystemTime, std::path::PathBuf)>) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "jsonl") {
                if let Ok(t) = e.metadata().and_then(|m| m.modified()) { out.push((t, p)) }
            }
        }
    }
    let mut files = vec![];
    walk(sessions, &mut files);
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, f) in files.into_iter().take(10) {
        let Ok(text) = std::fs::read_to_string(&f) else { continue };
        for line in text.lines().rev().filter(|l| l.contains("\"used_percent\"")) {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
            let rl = &v["payload"]["rate_limits"];
            if rl["primary"].is_object() {
                let mut out = rl.clone();
                out["timestamp"] = v["timestamp"].clone();
                return Some(out);
            }
        }
    }
    None
}

#[cfg(test)]
mod limits_tests {
    #[test]
    fn codex_limits_takes_the_newest_event_with_windows() {
        let dir = std::env::temp_dir().join(format!("zinc-codex-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("2026/12/03")).unwrap();
        let line = |p: &str| format!(r#"{{"timestamp":"t","payload":{{"type":"token_count","rate_limits":{{"primary":{p},"secondary":null,"x":"used_percent"}}}}}}"#);
        std::fs::write(dir.join("2026/12/03/a.jsonl"), [line(r#"{"used_percent":40.0,"resets_at":1}"#), line(r#"{"used_percent":99.0,"resets_at":2}"#), line("null")].join("\n")).unwrap();
        let v = super::codex_limits(&dir).unwrap();
        assert_eq!(v["primary"]["used_percent"], 99.0);
        assert!(super::codex_limits(&dir.join("none")).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
