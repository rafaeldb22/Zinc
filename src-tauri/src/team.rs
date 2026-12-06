//! Team tabs: the mailbox for the user's view and the dispatcher's delivery into a psmux pane.
use crate::files::Paths;
use std::process::Command;
use tauri::State;

/// Hands a mailbox message to the agent in pane `pane` of the team's psmux session: the text typed literally, then
/// Enter. Terminal.tsx decides when (the recipient said «libre»); here only the typing.
#[tauri::command]
pub async fn team_deliver(team: String, pane: u32, text: String) -> Result<(), String> {
    crate::buzon::ruta(std::path::Path::new(""), &team)?; // the team id becomes part of a tmux target
    let target = format!("zinc-{team}:.{pane}");
    let mux = tmux().ok_or("falta psmux")?;
    // Blocking work (processes, the pause) off the async workers.
    tauri::async_runtime::spawn_blocking(move || {
        run(&mux, &["send-keys", "-t", &target, "-l", "--", &una_linea(&text)])?;
        // Codex drops an Enter that comes while it still takes in the typed burst: 400-500 ms failed with ~300
        // characters, 1-1.5 s worked (Codex 0.174, psmux 3.4.0). psmux's paste-buffer is no way out: it pastes the
        // Windows clipboard.
        std::thread::sleep(std::time::Duration::from_millis(1500));
        run(&mux, &["send-keys", "-t", &target, "Enter"])
    }).await.map_err(|e| e.to_string())?
}

/// No control characters (Enter, Escape, Ctrl+…) can reach the pane: they would submit early or drive the TUI.
fn una_linea(t: &str) -> String {
    t.chars().map(|c| if c.is_control() { ' ' } else { c }).take(1000).collect()
}

/// The same lookup as the team command in Terminal.tsx: tmux.exe on PATH, else the psmux Zinc installs.
fn tmux() -> Option<std::path::PathBuf> {
    let on_path = std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join("tmux.exe")).find(|f| f.is_file()));
    on_path.or_else(|| Some(std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Zinc/tools/psmux-3.4.0/tmux.exe")).filter(|f| f.is_file()))
}

fn run(mux: &std::path::Path, args: &[&str]) -> Result<(), String> {
    let mut cmd = Command::new(mux);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let out = cmd.args(args).output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(()) } else { Err(format!("psmux: {}", String::from_utf8_lossy(&out.stderr).trim())) }
}

/// False when zinc-equipo.exe is missing: the mailbox panel warns that «libre» notices are off.
#[tauri::command]
pub fn team_cli() -> bool {
    crate::pty::equipo_exe().is_some()
}

/// The team's mailbox for the user's view (the watcher emits `buzon-changed` with the team id).
#[tauri::command]
pub fn team_mailbox(paths: State<Paths>, team: String) -> Result<Vec<crate::buzon::Mensaje>, String> {
    // Created now so the native-inbox watcher recognises this team from its first message.
    let _ = std::fs::create_dir_all(crate::buzon::ruta(&paths.vault(), &team)?.parent().unwrap());
    crate::buzon::leer(&paths.vault(), &team)
}

#[cfg(test)]
mod tests {
    #[test]
    fn delivered_text_has_no_control_keys() {
        assert_eq!(super::una_linea("hola\r\n\u{1b}[A\u{3}\u{7f}\tñ \"x\""), "hola   [A   ñ \"x\"");
        assert_eq!(super::una_linea(&"a".repeat(2000)).len(), 1000);
    }
}
