//! The vault: a folder of Markdown files that is the source of truth (like Obsidian).
//! SQLite is only an index rebuilt from these files. Claude Code / Codex and Syncthing write here too,
//! so a watcher tells the frontend which files changed.
use crate::access::Access;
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

/// Images pasted or inserted into notes live in `Adjuntos/` (like Obsidian attachments), so they sync and the AI sees them.
pub const ASSET_DIR: &str = "Adjuntos";
const IMAGE_EXT: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];
const MAX_ASSET: u64 = 25 * 1024 * 1024;

/// A bare image file name (no folders) inside `Adjuntos/`.
fn asset_path(paths: &Paths, name: &str) -> Result<PathBuf, String> {
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if name.contains(['/', '\\', ':']) || !IMAGE_EXT.contains(&ext.as_str()) {
        return Err("solo se admiten imágenes en Adjuntos".into());
    }
    contained(&paths.vault(), &format!("{ASSET_DIR}/{name}"))
}

/// Keeps characters that are safe in file names on every OS; never overwrites an existing attachment.
fn free_asset_name(paths: &Paths, wanted: &str) -> Result<(String, PathBuf), String> {
    let p = Path::new(wanted);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let stem: String = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").chars()
        .map(|c| if c.is_alphanumeric() || " -_.".contains(c) { c } else { '-' }).collect();
    let stem = stem.trim().trim_matches('.');
    let stem = if stem.is_empty() { "imagen" } else { stem };
    for i in 0..1000 {
        let name = if i == 0 { format!("{stem}.{ext}") } else { format!("{stem} {i}.{ext}") };
        let path = asset_path(paths, &name)?;
        if !path.exists() {
            return Ok((name, path));
        }
    }
    Err("demasiadas imágenes con ese nombre".into())
}

fn write_asset(paths: &Paths, wanted: &str, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() as u64 > MAX_ASSET {
        return Err(format!("imagen demasiado grande (máx. {} MB)", MAX_ASSET / 1024 / 1024));
    }
    let (name, path) = free_asset_name(paths, wanted)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Copies an image the user picked into `Adjuntos/`; returns its final file name.
#[tauri::command]
pub fn vault_asset_import(paths: State<Paths>, access: State<Access>, src: String) -> Result<String, String> {
    let src = PathBuf::from(src);
    access.check(&src)?;
    let name = src.file_name().and_then(|n| n.to_str()).unwrap_or("imagen").to_string();
    asset_path(&paths, &name)?; // reject non-images before reading
    if fs::metadata(&src).map_err(|e| e.to_string())?.len() > MAX_ASSET {
        return Err(format!("imagen demasiado grande (máx. {} MB)", MAX_ASSET / 1024 / 1024));
    }
    write_asset(&paths, &name, &fs::read(&src).map_err(|e| e.to_string())?)
}

/// Saves a pasted image (base64) into `Adjuntos/`; returns its final file name.
#[tauri::command]
pub fn vault_asset_write(paths: State<Paths>, name: String, base64: String) -> Result<String, String> {
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, base64).map_err(|e| e.to_string())?;
    write_asset(&paths, &name, &bytes)
}

#[tauri::command]
pub fn vault_asset_read(paths: State<Paths>, name: String) -> Result<String, String> {
    let p = asset_path(&paths, &name)?;
    if fs::metadata(&p).map_err(|e| e.to_string())?.len() > MAX_ASSET {
        return Err("imagen demasiado grande".into());
    }
    Ok(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, fs::read(p).map_err(|e| e.to_string())?))
}

/// Starts watching the vault; emits `vault-changed` with the relative paths of touched .md files
/// and `buzon-changed` with the id of a team whose mailbox changed.
pub fn watch(app: &AppHandle, root: PathBuf) -> Result<notify::RecommendedWatcher, String> {
    let app = app.clone();
    let r = root.clone();
    let teams = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".claude").join("teams")).filter(|t| t.is_dir());
    let teams_dir = teams.clone();
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        let rels: Vec<String> = ev.paths.iter().filter_map(|p| rel_of(&r, p)).collect();
        if !rels.is_empty() {
            let _ = app.emit("vault-changed", rels);
        }
        for team in ev.paths.iter().filter_map(|p| crate::buzon::equipo_de(&r, p)) {
            let _ = app.emit("buzon-changed", team);
        }
        // Native Claude Code inboxes: read as soon as they change, before the agent empties them.
        let Some(teams) = teams.as_deref() else { return };
        for p in &ev.paths {
            let Some((sesion, rol)) = crate::buzon::inbox_de(teams, p) else { continue };
            let Some(team) = crate::buzon::equipo_de_sesion(&r, &sesion) else { continue };
            if fs::read_to_string(p).is_ok_and(|json| crate::buzon::importar_inbox(&r, &team, &rol, &json) > 0) {
                let _ = app.emit("buzon-changed", team);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    w.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    if let Some(t) = teams_dir { let _ = w.watch(&t, RecursiveMode::Recursive); } // shortcut: only if it exists at startup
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

    #[test]
    fn assets_are_images_inside_adjuntos() {
        let dir = std::env::temp_dir().join(format!("zinc-asset-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let paths = Paths { data_dir: dir.clone(), config_file: dir.join("config.json") };
        assert!(asset_path(&paths, "foto.PNG").is_ok());
        assert!(asset_path(&paths, "nota.md").is_err());
        assert!(asset_path(&paths, "../foto.png").is_err());
        assert!(asset_path(&paths, "a/foto.png").is_err());
        assert!(asset_path(&paths, "..").is_err());
        let a = write_asset(&paths, "Mi foto?.png", b"x").unwrap();
        let b = write_asset(&paths, "Mi foto?.png", b"y").unwrap();
        assert_eq!((a.as_str(), b.as_str()), ("Mi foto-.png", "Mi foto- 1.png"));
        assert!(write_asset(&paths, "x.exe", b"z").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
