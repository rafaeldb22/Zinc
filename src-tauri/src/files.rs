//! Local file store, folder scanning for connectors, exports and SQLite backups.
//! Originals are copied into a content-addressed store (`files/ab/abcdef….ext`) and never modified.
use crate::access::Access;
use crate::db::{self, Db};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager, State};

pub const MAX_IMPORT: u64 = 200 * 1024 * 1024;
const MAX_TEXT: u64 = 20 * 1024 * 1024;
const MAX_FETCH: usize = 5 * 1024 * 1024;

pub struct Paths {
    pub data_dir: PathBuf,
    pub config_file: PathBuf,
}

impl Paths {
    pub fn files(&self) -> PathBuf {
        self.data_dir.join("files")
    }
    pub fn db(&self) -> PathBuf {
        self.data_dir.join("zinc.db")
    }
    pub fn backups(&self) -> PathBuf {
        self.data_dir.join("backups")
    }
    pub fn vault(&self) -> PathBuf {
        self.data_dir.join("vault")
    }
    /// Snapshots exchanged between this user's computers (Syncthing folder `zinc-state`).
    pub fn sync(&self) -> PathBuf {
        self.data_dir.join("sync")
    }
}

/// Reads `config.json` (only `dataDir` today) and falls back to the OS app-data folder.
pub fn resolve(app: &AppHandle) -> Result<Paths, String> {
    let config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let config_file = config_dir.join("config.json");
    let custom = fs::read_to_string(&config_file)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("dataDir").and_then(|d| d.as_str()).map(PathBuf::from));
    // ZINC_DATA_DIR overrides everything (tests, portable use).
    let custom = std::env::var_os("ZINC_DATA_DIR").map(PathBuf::from).or(custom);
    let data_dir = match custom {
        Some(d) => d,
        None => app.path().app_data_dir().map_err(|e| e.to_string())?,
    };
    fs::create_dir_all(data_dir.join("files")).map_err(|e| e.to_string())?;
    fs::create_dir_all(data_dir.join("backups")).map_err(|e| e.to_string())?;
    fs::create_dir_all(data_dir.join("vault")).map_err(|e| e.to_string())?;
    fs::create_dir_all(data_dir.join("sync")).map_err(|e| e.to_string())?;
    // Half-written snapshots (`*.tmp`) must never be sent to the other computer.
    let _ = fs::write(data_dir.join("sync").join(".stignore"), "*.tmp\n");
    Ok(Paths { data_dir, config_file })
}

/// Joins an untrusted relative path under `root`, rejecting `..`, absolute parts and symlink escapes.
pub fn contained(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("ruta no permitida: {rel}"));
    }
    let joined = root.join(rel_path);
    if let (Ok(r), Ok(j)) = (root.canonicalize(), joined.canonicalize()) {
        if !j.starts_with(&r) {
            return Err(format!("ruta fuera de la carpeta autorizada: {rel}"));
        }
    }
    Ok(joined)
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

fn clean_ext(p: &Path) -> String {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    sha256: String,
    size: u64,
    stored: String,
    name: String,
    ext: String,
    mtime: u64,
}

fn mtime(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn data_info(paths: State<Paths>) -> serde_json::Value {
    serde_json::json!({ "dataDir": paths.data_dir, "configured": paths.config_file.exists() })
}

/// Persists the chosen data folder; takes effect on next start (the DB is already open).
#[tauri::command]
pub fn set_data_dir(paths: State<Paths>, access: State<Access>, dir: Option<String>) -> Result<(), String> {
    let mut cfg = serde_json::json!({});
    if let Some(d) = dir {
        let p = PathBuf::from(&d);
        access.check(&p)?;
        fs::create_dir_all(&p).map_err(|e| e.to_string())?;
        cfg["dataDir"] = serde_json::Value::String(d);
    }
    fs::write(&paths.config_file, cfg.to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn file_import(paths: State<Paths>, access: State<Access>, src: String) -> Result<Imported, String> {
    let src = PathBuf::from(src);
    access.check(&src)?;
    let meta = fs::metadata(&src).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("no es un archivo".into());
    }
    if meta.len() > MAX_IMPORT {
        return Err(format!("archivo demasiado grande (máx. {} MB)", MAX_IMPORT / 1024 / 1024));
    }
    let sha = sha256_file(&src)?;
    let ext = clean_ext(&src);
    let rel = format!("{}/{}{}", &sha[..2], sha, if ext.is_empty() { String::new() } else { format!(".{ext}") });
    let dest = paths.files().join(&rel);
    if !dest.exists() {
        fs::create_dir_all(dest.parent().unwrap()).map_err(|e| e.to_string())?;
        fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    }
    Ok(Imported {
        sha256: sha,
        size: meta.len(),
        stored: rel,
        name: src.file_name().and_then(|n| n.to_str()).unwrap_or("archivo").to_string(),
        ext,
        mtime: mtime(&meta),
    })
}

#[tauri::command]
pub fn file_read_text(paths: State<Paths>, stored: String) -> Result<String, String> {
    read_text(&contained(&paths.files(), &stored)?)
}

#[tauri::command]
pub fn file_read_base64(paths: State<Paths>, stored: String) -> Result<String, String> {
    let p = contained(&paths.files(), &stored)?;
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    Ok(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes))
}

#[tauri::command]
pub fn file_abs(paths: State<Paths>, stored: String) -> Result<String, String> {
    Ok(contained(&paths.files(), &stored)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn file_delete(paths: State<Paths>, stored: String) -> Result<(), String> {
    let p = contained(&paths.files(), &stored)?;
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn read_text(p: &Path) -> Result<String, String> {
    let meta = fs::metadata(p).map_err(|e| e.to_string())?;
    if meta.len() > MAX_TEXT {
        return Err("archivo de texto demasiado grande".into());
    }
    Ok(String::from_utf8_lossy(&fs::read(p).map_err(|e| e.to_string())?).into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    rel: String,
    abs: String,
    size: u64,
    mtime: u64,
}

/// Lists files under an authorized folder (chosen by the user through the native dialog).
#[tauri::command]
pub fn dir_scan(access: State<Access>, root: String, recursive: bool) -> Result<Vec<Entry>, String> {
    let root = PathBuf::from(root);
    access.check(&root)?;
    if !root.is_dir() {
        return Err("la carpeta no existe".into());
    }
    let mut out = Vec::new();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        for e in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let ft = match e.file_type() {
                Ok(t) => t,
                Err(_) => continue,
            };
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                if recursive {
                    stack.push(p);
                }
            } else if let Ok(meta) = e.metadata() {
                let rel = p.strip_prefix(&root).unwrap_or(&p).to_string_lossy().replace('\\', "/");
                out.push(Entry { rel, abs: p.to_string_lossy().into_owned(), size: meta.len(), mtime: mtime(&meta) });
                if out.len() >= 20_000 {
                    return Ok(out);
                }
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn ext_read_text(access: State<Access>, root: String, rel: String) -> Result<String, String> {
    access.check(Path::new(&root))?;
    read_text(&contained(Path::new(&root), &rel)?)
}

#[tauri::command]
pub fn picked_read_text(access: State<Access>, path: String) -> Result<String, String> {
    access.check(Path::new(&path))?;
    read_text(Path::new(&path))
}

#[tauri::command]
pub fn ext_resolve(access: State<Access>, root: String, rel: String) -> Result<String, String> {
    access.check(Path::new(&root))?;
    Ok(contained(Path::new(&root), &rel)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn file_write_text(access: State<Access>, path: String, content: String) -> Result<(), String> {
    let p = PathBuf::from(path);
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("ruta inválida".into());
    }
    access.check(&p)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    status: u16,
    content_type: String,
    body: String,
    final_url: String,
}

#[tauri::command]
pub async fn url_fetch(url: String) -> Result<Fetched, String> {
    use futures_util::StreamExt;
    check_public_url(&url)?;
    // Every redirect hop is re-checked so a public URL can't bounce to a LAN/loopback address.
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 || check_public_url(attempt.url().as_str()).is_err() {
            attempt.stop()
        } else {
            attempt.follow()
        }
    });
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(policy)
        .dns_resolver(std::sync::Arc::new(PublicOnlyResolver))
        .user_agent("Zinc/0.1 (desktop)")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let content_type = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut body: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        let room = MAX_FETCH - body.len();
        body.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if body.len() >= MAX_FETCH {
            break;
        }
    }
    Ok(Fetched { status, content_type, body: String::from_utf8_lossy(&body).into_owned(), final_url })
}

/// Only public http(s) hosts: rejects credentials, loopback/private/link-local IPs and local names.
/// (Names that resolve to private IPs via DNS are not resolved here.)
pub fn check_public_url(raw: &str) -> Result<(), String> {
    let u = reqwest::Url::parse(raw).map_err(|_| "URL inválida".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some() {
        return Err("solo se admiten URLs http(s) sin credenciales".into());
    }
    let blocked = match u.host() {
        None => true,
        Some(url::Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || d.ends_with(".internal")
        }
        Some(url::Host::Ipv4(ip)) => !is_public_ip(std::net::IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => !is_public_ip(std::net::IpAddr::V6(ip)),
    };
    if blocked {
        return Err("no se permiten direcciones locales o privadas".into());
    }
    Ok(())
}

/// Public unicast only. IPv4-mapped/compatible IPv6 addresses are judged as IPv4.
pub fn is_public_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast()
                || v4.is_multicast() || v4.is_documentation() || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64)      // 100.64.0.0/10 CGNAT
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)   // 192.0.0.0/24
                || (o[0] == 198 && (o[1] & 0xfe) == 18)      // 198.18.0.0/15 benchmarking
                || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped().or_else(|| v6.to_ipv4()) {
                return is_public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            // Only global unicast (2000::/3). 6to4 is judged by its embedded IPv4; NAT64 (64:ff9b::/96),
            // ULA, link/site-local and multicast fall outside 2000::/3 and are refused.
            if (s[0] & 0xe000) != 0x2000 {
                return false;
            }
            if s[0] == 0x2002 {
                let v4 = std::net::Ipv4Addr::new((s[1] >> 8) as u8, s[1] as u8, (s[2] >> 8) as u8, s[2] as u8);
                return is_public_ip(IpAddr::V4(v4));
            }
            // 2001::/23 (IETF protocol assignments, incl. Teredo 2001::/32) and 2001:db8::/32 (documentation)
            !(s[0] == 0x2001 && (s[1] < 0x0200 || s[1] == 0x0db8))
        }
    }
}

/// DNS resolver that drops non-public addresses, so a public name can't resolve to the LAN and the
/// connection uses exactly the addresses that passed the check (no rebinding window).
struct PublicOnlyResolver;

impl reqwest::dns::Resolve for PublicOnlyResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.filter(|a| is_public_ip(a.ip())).collect();
            if addrs.is_empty() {
                return Err("el nombre resuelve a una dirección local o privada".into());
            }
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

// ---------- backups ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    path: String,
    sha256: String,
    size: u64,
    files_copied: u64,
}

fn valid_label(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn copy_missing(from: &Path, to: &Path) -> Result<u64, String> {
    let mut n = 0;
    if !from.is_dir() {
        return Ok(0);
    }
    for sub in fs::read_dir(from).map_err(|e| e.to_string())?.flatten() {
        if !sub.path().is_dir() {
            continue;
        }
        let target_dir = to.join(sub.file_name());
        for f in fs::read_dir(sub.path()).map_err(|e| e.to_string())?.flatten() {
            let dest = target_dir.join(f.file_name());
            if !dest.exists() {
                fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
                fs::copy(f.path(), &dest).map_err(|e| e.to_string())?;
                n += 1;
            }
        }
    }
    Ok(n)
}

/// `VACUUM INTO` produces a consistent snapshot even with WAL. Files are content-addressed and
/// immutable, so a shared `files/` folder next to the snapshots only receives new blobs.
#[tauri::command]
pub fn backup_create(db: State<Db>, paths: State<Paths>, access: State<Access>, dest_dir: Option<String>, label: String) -> Result<BackupInfo, String> {
    if !valid_label(&label) {
        return Err("etiqueta de copia inválida".into());
    }
    let dir = dest_dir.map(PathBuf::from).unwrap_or_else(|| paths.backups());
    access.check(&dir)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(format!("zinc-{label}.db"));
    if target.exists() {
        return Err("ya existe una copia con ese nombre".into());
    }
    let target_str = target.to_string_lossy().into_owned();
    db::with(&db, |c| c.execute("VACUUM INTO ?1", [&target_str]).map(|_| ()).map_err(|e| e.to_string()))?;
    let files_copied = copy_missing(&paths.files(), &dir.join("files"))?;
    Ok(BackupInfo {
        sha256: sha256_file(&target)?,
        size: fs::metadata(&target).map_err(|e| e.to_string())?.len(),
        path: target_str,
        files_copied,
    })
}

#[tauri::command]
pub fn backup_verify(access: State<Access>, path: String) -> Result<serde_json::Value, String> {
    let p = PathBuf::from(&path);
    access.check(&p)?;
    verify(&p)
}

fn verify(p: &Path) -> Result<serde_json::Value, String> {
    let conn = rusqlite::Connection::open_with_flags(p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    let result: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "ok": result == "ok", "result": result, "schemaVersion": version, "sha256": sha256_file(p)? }))
}

/// Restores a snapshot. The current DB is first saved as `pre-restore-<label>.db` so nothing is lost.
#[tauri::command]
pub fn backup_restore(db: State<Db>, paths: State<Paths>, access: State<Access>, path: String, label: String) -> Result<(), String> {
    if !valid_label(&label) {
        return Err("etiqueta inválida".into());
    }
    let src = PathBuf::from(&path);
    access.check(&src)?;
    replace_db(&db, &paths.db(), &paths.backups().join(format!("pre-restore-{label}.db")), &src, None)?;
    if let Some(parent) = src.parent() {
        copy_missing(&parent.join("files"), &paths.files())?;
    }
    Ok(())
}

/// Copies `src` next to the DB first and checks that copy (integrity and, if given, its sha256), so a failed
/// copy or a source rewritten meanwhile (Syncthing) never touches zinc.db. Then saves the open DB to
/// `safety` and swaps the files with a rename.
fn replace_db(db: &Db, dbp: &Path, safety: &Path, src: &Path, sha256: Option<&str>) -> Result<(), String> {
    let incoming = dbp.with_extension("db.incoming");
    let checked = (|| {
        fs::copy(src, &incoming).map_err(|e| e.to_string())?;
        let check = verify(&incoming)?;
        if check["ok"] != serde_json::Value::Bool(true) {
            return Err(format!("la copia no supera la verificación de integridad: {}", check["result"]));
        }
        if sha256.is_some_and(|s| check["sha256"].as_str() != Some(s)) {
            return Err("la copia del otro equipo aún no ha llegado entera; vuelve a intentarlo en un momento".to_string());
        }
        Ok(())
    })();
    if let Err(e) = checked {
        let _ = fs::remove_file(&incoming);
        return Err(e);
    }
    let safety_str = safety.to_string_lossy().into_owned();
    let mut guard = db.0.lock().map_err(|_| "base de datos bloqueada")?;
    if let Some(c) = guard.as_ref() {
        c.execute("VACUUM INTO ?1", [&safety_str]).map_err(|e| e.to_string())?;
    }
    *guard = None; // closes the connection so the file can be replaced
    for suffix in ["-wal", "-shm"] {
        let _ = fs::remove_file(PathBuf::from(format!("{}{}", dbp.display(), suffix)));
    }
    let renamed = fs::rename(&incoming, dbp);
    *guard = Some(db::open(dbp)?); // the new DB, or the old one if the rename failed
    renamed.map_err(|e| e.to_string())
}

// ---------- sync between this user's computers (snapshots in `sync/`, shared by Syncthing) ----------

#[derive(Serialize)]
pub struct Snapshot {
    sha256: String,
    size: u64,
}

/// Writes `<dir>/<name>.db` with `VACUUM INTO` a temporary file and a rename, so Syncthing
/// (which ignores `*.tmp`) never sends a half-written snapshot.
fn export_snapshot(db: &Db, dir: &Path, name: &str) -> Result<Snapshot, String> {
    if !valid_label(name) {
        return Err("nombre de equipo inválido".into());
    }
    let tmp = dir.join(format!("{name}.db.tmp"));
    let _ = fs::remove_file(&tmp);
    let tmp_str = tmp.to_string_lossy().into_owned();
    db::with(db, |c| c.execute("VACUUM INTO ?1", [&tmp_str]).map(|_| ()).map_err(|e| e.to_string()))?;
    let snap = Snapshot { sha256: sha256_file(&tmp)?, size: fs::metadata(&tmp).map_err(|e| e.to_string())?.len() };
    fs::rename(&tmp, dir.join(format!("{name}.db"))).map_err(|e| e.to_string())?;
    Ok(snap)
}

/// Folders Syncthing shares besides the vault: the snapshots and the content-addressed library.
#[tauri::command]
pub fn state_dirs(paths: State<Paths>) -> serde_json::Value {
    serde_json::json!({ "state": paths.sync(), "files": paths.files() })
}

#[tauri::command]
pub fn state_export(db: State<Db>, paths: State<Paths>, name: String) -> Result<Snapshot, String> {
    export_snapshot(&db, &paths.sync(), &name)
}

/// Replaces this computer's DB with the other one's snapshot (the current DB is kept as `pre-restore-<label>.db`).
#[tauri::command]
pub fn state_import(db: State<Db>, paths: State<Paths>, name: String, sha256: String, label: String) -> Result<(), String> {
    if !valid_label(&name) || !valid_label(&label) {
        return Err("etiqueta inválida".into());
    }
    replace_db(&db, &paths.db(), &paths.backups().join(format!("pre-restore-{label}.db")), &paths.sync().join(format!("{name}.db")), Some(&sha256))
}

/// Manifest `<name>.json` of a computer's snapshot; `None` when that computer has not exported yet.
#[tauri::command]
pub fn state_read(paths: State<Paths>, name: String) -> Result<Option<String>, String> {
    if !valid_label(&name) {
        return Err("nombre de equipo inválido".into());
    }
    match fs::read_to_string(paths.sync().join(format!("{name}.json"))) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn state_write(paths: State<Paths>, name: String, content: String) -> Result<(), String> {
    if !valid_label(&name) {
        return Err("nombre de equipo inválido".into());
    }
    let tmp = paths.sync().join(format!("{name}.json.tmp"));
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, paths.sync().join(format!("{name}.json"))).map_err(|e| e.to_string())
}

/// Snapshots in a backups folder (default: the data folder's `backups/`).
#[tauri::command]
pub fn backup_list(paths: State<Paths>, access: State<Access>, dir: Option<String>) -> Result<Vec<Entry>, String> {
    let d = dir.map(PathBuf::from).unwrap_or_else(|| paths.backups());
    access.check(&d)?;
    let mut out = Vec::new();
    for e in fs::read_dir(&d).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.ends_with(".db") && (name.starts_with("zinc-") || name.starts_with("pre-restore-")) {
            if let Ok(meta) = e.metadata() {
                out.push(Entry { rel: name, abs: e.path().to_string_lossy().into_owned(), size: meta.len(), mtime: mtime(&meta) });
            }
        }
    }
    out.sort_by_key(|e| std::cmp::Reverse(e.mtime));
    Ok(out)
}

/// Deletes one snapshot file (retention). Only Zinc snapshot names inside authorized folders.
#[tauri::command]
pub fn backup_delete(access: State<Access>, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !(name.starts_with("zinc-") && name.ends_with(".db")) {
        return Err("solo se pueden borrar copias de Zinc".into());
    }
    access.check(&p)?;
    fs::remove_file(p).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn containment() {
        let root = std::env::temp_dir();
        assert!(contained(&root, "../etc/passwd").is_err());
        assert!(contained(&root, "C:\\Windows\\x").is_err());
        assert!(contained(&root, "/abs").is_err());
        assert!(contained(&root, "").is_err());
        assert!(contained(&root, "sub/file.md").is_ok());
        assert!(valid_label("2026-12-02_1010"));
        assert!(!valid_label("../x"));
    }

    #[test]
    fn snapshot_round_trip_between_two_data_dirs() {
        let root = std::env::temp_dir().join(format!("zinc-state-{}", std::process::id()));
        let (a, b, shared) = (root.join("a"), root.join("b"), root.join("shared"));
        for d in [&a, &b, &shared] {
            fs::create_dir_all(d).unwrap();
        }
        let open = |dir: &Path| Db(std::sync::Mutex::new(Some(db::open(&dir.join("zinc.db")).unwrap())));
        let (da, dbb) = (open(&a), open(&b));
        db::with(&da, |c| c.execute_batch("CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('de A');").map_err(|e| e.to_string())).unwrap();
        db::with(&dbb, |c| c.execute_batch("CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('de B');").map_err(|e| e.to_string())).unwrap();

        let snap = export_snapshot(&da, &shared, "EQUIPO-A").unwrap();
        assert!(!shared.join("EQUIPO-A.db.tmp").exists());
        let src = shared.join("EQUIPO-A.db");
        // A wrong checksum (snapshot still arriving) is refused and leaves B untouched.
        assert!(replace_db(&dbb, &b.join("zinc.db"), &b.join("pre-1.db"), &src, Some("0000")).is_err());
        let v: String = db::with(&dbb, |c| c.query_row("SELECT v FROM t", [], |r| r.get(0)).map_err(|e| e.to_string())).unwrap();
        assert_eq!(v, "de B");
        assert!(!b.join("zinc.db.incoming").exists() && !b.join("pre-1.db").exists());
        replace_db(&dbb, &b.join("zinc.db"), &b.join("pre-2.db"), &src, Some(&snap.sha256)).unwrap();
        let v: String = db::with(&dbb, |c| c.query_row("SELECT v FROM t", [], |r| r.get(0)).map_err(|e| e.to_string())).unwrap();
        assert_eq!(v, "de A");
        // The replaced DB was kept.
        let old = rusqlite::Connection::open(b.join("pre-2.db")).unwrap();
        let v: String = old.query_row("SELECT v FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(v, "de B");
        drop((da, dbb, old));
        let _ = fs::remove_dir_all(&root);
    }
}
