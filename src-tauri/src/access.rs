//! Filesystem access control. The frontend can never name an arbitrary path: files and folders
//! enter the allowlist only through native dialogs opened *by the backend* or OS drag-and-drop.
//! Folder grants persist in `roots.json` (config dir), which only this module writes.
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct Access {
    roots: Mutex<HashSet<PathBuf>>, // folders (persisted)
    files: Mutex<HashSet<PathBuf>>, // single files for this session (open/save dialogs, drops)
    store: PathBuf,
}

fn canon(p: &Path) -> PathBuf {
    p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
}

fn resolve_strict(p: &Path) -> Option<PathBuf> {
    use std::path::Component;
    if !p.is_absolute() || p.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return None;
    }
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    let mut cur = p.to_path_buf();
    loop {
        if cur.exists() {
            let mut base = cur.canonicalize().ok()?;
            for part in tail.iter().rev() {
                base.push(part);
            }
            return Some(base);
        }
        match (cur.file_name(), cur.parent()) {
            (Some(name), Some(parent)) => {
                tail.push(name.to_os_string());
                cur = parent.to_path_buf();
            }
            _ => return None,
        }
    }
}

impl Access {
    pub fn load(config_dir: &Path, data_dir: &Path) -> Self {
        let store = config_dir.join("roots.json");
        let mut roots: HashSet<PathBuf> = fs::read_to_string(&store)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<PathBuf>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            .collect();
        roots.insert(canon(&data_dir.join("backups")));
        Access { roots: Mutex::new(roots), files: Mutex::new(HashSet::new()), store }
    }

    fn persist(&self, roots: &HashSet<PathBuf>) {
        let v: Vec<&PathBuf> = roots.iter().collect();
        let _ = fs::write(&self.store, serde_json::to_string(&v).unwrap_or_default());
    }

    pub fn grant_root(&self, p: &Path) {
        let mut r = self.roots.lock().unwrap();
        r.insert(canon(p));
        self.persist(&r);
    }

    pub fn grant_file(&self, p: &Path) {
        self.files.lock().unwrap().insert(canon(p));
    }

    pub fn revoke_root(&self, p: &Path) {
        let mut r = self.roots.lock().unwrap();
        r.remove(&canon(p));
        self.persist(&r);
    }

    /// True when `p` is a granted file or lies inside a granted folder. Paths with `..` are refused
    /// outright; the nearest existing ancestor is canonicalized (resolving symlinks) and only plain
    /// components are re-appended. If canonicalization fails, access is denied.
    pub fn allows(&self, p: &Path) -> bool {
        let Some(c) = resolve_strict(p) else { return false };
        if self.files.lock().unwrap().contains(&c) {
            return true;
        }
        self.roots.lock().unwrap().iter().any(|r| c.starts_with(r))
    }

    pub fn check(&self, p: &Path) -> Result<(), String> {
        if self.allows(p) {
            Ok(())
        } else {
            Err(format!("Acceso denegado: {} no fue autorizado mediante un diálogo", p.display()))
        }
    }
}

fn to_path(fp: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
    fp.into_path().ok()
}

#[tauri::command]
pub async fn pick_files(app: AppHandle, access: State<'_, Access>, multiple: bool, extensions: Vec<String>) -> Result<Vec<String>, String> {
    let mut d = app.dialog().file();
    if !extensions.is_empty() {
        let exts: Vec<&str> = extensions.iter().map(|s| s.as_str()).collect();
        d = d.add_filter("Archivos compatibles", &exts);
    }
    let picked: Vec<PathBuf> = if multiple {
        d.blocking_pick_files().unwrap_or_default().into_iter().filter_map(to_path).collect()
    } else {
        d.blocking_pick_file().and_then(to_path).into_iter().collect()
    };
    for p in &picked {
        access.grant_file(p);
    }
    Ok(picked.iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle, access: State<'_, Access>) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder().and_then(to_path);
    if let Some(p) = &picked {
        access.grant_root(p);
    }
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn pick_save(app: AppHandle, access: State<'_, Access>, default_name: String, extension: String) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter(&extension, &[extension.as_str()])
        .blocking_save_file()
        .and_then(to_path);
    if let Some(p) = &picked {
        access.grant_file(p);
    }
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn revoke_folder(access: State<Access>, path: String) {
    access.revoke_root(Path::new(&path));
}

/// OS drag-and-drop onto the window grants access to exactly the dropped files.
pub fn on_drop(app: &AppHandle, paths: &[PathBuf]) {
    if let Some(a) = app.try_state::<Access>() {
        for p in paths {
            if p.is_file() {
                a.grant_file(p);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allowlist() {
        let tmp = std::env::temp_dir().join(format!("zinc-access-{}", std::process::id()));
        let root = tmp.join("root");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/a.md"), "x").unwrap();
        let a = Access::load(&tmp, &tmp);
        assert!(!a.allows(&root.join("sub/a.md")));
        a.grant_root(&root);
        assert!(a.allows(&root.join("sub/a.md")));
        assert!(a.allows(&root.join("new.md")));
        assert!(a.allows(&root.join("nueva/carpeta/x.md")));
        assert!(!a.allows(&root.join("sub/../../outside.md")));
        assert!(!a.allows(&root.join("sub").join("..").join("..").join("x")));
        assert!(!a.allows(Path::new("relative/x.md")));
        assert!(!a.allows(Path::new("C:\\Windows\\win.ini")));
        let reloaded = Access::load(&tmp, &tmp);
        assert!(reloaded.allows(&root.join("sub/a.md")));
        fs::remove_dir_all(&tmp).ok();
    }
}
