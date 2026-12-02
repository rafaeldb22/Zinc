//! The vault: a folder of Markdown files that is the source of truth (like Obsidian).
//! SQLite is only an index rebuilt from these files. Claude Code / Codex and Syncthing write here too,
//! so a watcher tells the frontend which files changed.
use crate::files::{contained, Paths};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

// Held only to keep the watcher alive for the app lifetime.
pub struct VaultWatch(#[allow(dead_code)] pub Mutex<Option<notify::RecommendedWatcher>>);

#[derive(Serialize)]
pub struct VaultFile {
    rel: String,
    mtime: i64,
    size: u64,
}

/// Folders that belong to other tools (Obsidian, Syncthing, Claude Code), never indexed.
fn hidden(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

fn rel_of(root: &Path, p: &Path) -> Option<String> {
    let rel = p.strip_prefix(root).ok()?;
    if rel.components().any(|c| hidden(&c.as_os_str().to_string_lossy())) {
        return None;
    }
    let s = rel.to_string_lossy().replace('\\', "/");
    s.to_lowercase().ends_with(".md").then_some(s)
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<VaultFile>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        let Ok(md) = e.metadata() else { continue };
        if md.is_dir() {
            if !hidden(&e.file_name().to_string_lossy()) {
                walk(root, &p, out);
            }
        } else if let Some(rel) = rel_of(root, &p) {
            let mtime = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
            out.push(VaultFile { rel, mtime, size: md.len() });
        }
    }
}

fn md_path(paths: &Paths, rel: &str) -> Result<PathBuf, String> {
    if !rel.to_lowercase().ends_with(".md") {
        return Err("solo se admiten archivos .md".into());
    }
    contained(&paths.vault(), rel)
}

#[tauri::command]
pub fn vault_dir(paths: State<Paths>) -> String {
    paths.vault().to_string_lossy().into_owned()
}

#[tauri::command]
pub fn vault_list(paths: State<Paths>) -> Vec<VaultFile> {
    let root = paths.vault();
    let mut out = Vec::new();
    walk(&root, &root, &mut out);
    out
}

#[tauri::command]
pub fn vault_read(paths: State<Paths>, rel: String) -> Result<String, String> {
    fs::read_to_string(md_path(&paths, &rel)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn vault_write(paths: State<Paths>, rel: String, content: String) -> Result<(), String> {
    let p = md_path(&paths, &rel)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Write-then-rename so Syncthing and the watcher never see a half-written file.
    let tmp = p.with_extension("md.zinc-tmp");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn vault_delete(paths: State<Paths>, rel: String) -> Result<(), String> {
    let p = md_path(&paths, &rel)?;
    match fs::remove_file(p) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Starts watching the vault; emits `vault-changed` with the relative paths of touched .md files.
pub fn watch(app: &AppHandle, root: PathBuf) -> Result<notify::RecommendedWatcher, String> {
    let app = app.clone();
    let r = root.clone();
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        let rels: Vec<String> = ev.paths.iter().filter_map(|p| rel_of(&r, p)).collect();
        if !rels.is_empty() {
            let _ = app.emit("vault-changed", rels);
        }
    })
    .map_err(|e| e.to_string())?;
    w.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    Ok(w)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rel_skips_hidden_and_non_md() {
        let root = Path::new("C:/v");
        assert_eq!(rel_of(root, Path::new("C:/v/Notas/a.md")).as_deref(), Some("Notas/a.md"));
        assert_eq!(rel_of(root, Path::new("C:/v/.obsidian/a.md")), None);
        assert_eq!(rel_of(root, Path::new("C:/v/Notas/.stversions/a.md")), None);
        assert_eq!(rel_of(root, Path::new("C:/v/a.txt")), None);
    }
}
