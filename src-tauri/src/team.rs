//! JSON-RPC transport for the role sessions. Ordinary terminals still use ConPTY.
use crate::files::{contained, Paths};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{ipc::Channel, State};

struct Connection {
    child: Child,
    input: ChildStdin,
}

impl Drop for Connection {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct TeamConnections {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Connection>>,
}

#[tauri::command]
pub fn team_spawn(
    paths: State<Paths>,
    state: State<TeamConnections>,
    events: Channel<Option<serde_json::Value>>,
) -> Result<u32, String> {
    let mut cmd = Command::new("powershell.exe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned",
        "-Command", "$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); codex app-server --stdio; exit $LASTEXITCODE"])
        .current_dir(paths.vault())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let input = child.stdin.take().ok_or("entrada de Codex no disponible")?;
    let output = child.stdout.take().ok_or("salida de Codex no disponible")?;
    let id = state.next.fetch_add(1, Ordering::Relaxed);
    state.sessions.lock().map_err(|e| e.to_string())?.insert(id, Connection { child, input });
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Ok(message) = serde_json::from_str(&line) {
                if events.send(Some(message)).is_err() { break; }
            }
        }
        let _ = events.send(None);
    });
    Ok(id)
}

#[tauri::command]
pub fn team_rpc(state: State<TeamConnections>, id: u32, message: serde_json::Value) -> Result<(), String> {
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    let input = &mut sessions.get_mut(&id).ok_or("sesión de equipo cerrada")?.input;
    writeln!(input, "{message}").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn team_close(state: State<TeamConnections>, id: u32) {
    let session = state.sessions.lock().ok().and_then(|mut sessions| sessions.remove(&id));
    drop(session);
}

#[tauri::command]
pub fn team_task(paths: State<Paths>, rel: String) -> Result<String, String> {
    let name = rel.strip_prefix("Tareas/").ok_or("solo se admiten fichas de Tareas/")?;
    if !name.ends_with(".md") || name.contains(['/', '\\', ':']) {
        return Err("solo se admiten fichas Markdown directas de Tareas/".into());
    }
    let vault = paths.vault().canonicalize().map_err(|e| e.to_string())?;
    let tasks = vault.join("Tareas");
    let file = contained(&tasks, name)?.canonicalize().map_err(|e| e.to_string())?;
    if file.parent() != Some(tasks.as_path()) {
        return Err("la ficha está fuera de Tareas/".into());
    }
    std::fs::read_to_string(file).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn team_log(paths: State<Paths>, line: String) -> Result<(), String> {
    if !line.starts_with("- Zinc · reparto · ") || line.contains(['\r', '\n']) || line.len() > 900 {
        return Err("entrada de reparto no válida".into());
    }
    let board = contained(&paths.vault(), "Notas/Tablero del equipo.md")?;
    std::fs::OpenOptions::new().append(true).open(board)
        .and_then(|mut file| file.write_all(format!("\n{line}\n").as_bytes()))
        .map_err(|e| e.to_string())
}
