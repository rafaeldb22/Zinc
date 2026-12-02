//! LAN sync of the vault through a bundled Syncthing (the engine SyncTrayzor wraps).
//! Zinc starts it hidden, bound to loopback with a private API key, and stops it on exit.
//! The frontend configures folders/devices through `sync_api`, which only reaches `/rest/` on loopback.
use crate::files::Paths;
use sha2::{Digest, Sha256};
use std::fs;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

pub struct Sync {
    child: Mutex<Option<Child>>,
    port: Mutex<u16>,
    key: Mutex<String>,
}

impl Default for Sync {
    fn default() -> Self {
        Sync { child: Mutex::new(None), port: Mutex::new(0), key: Mutex::new(String::new()) }
    }
}

impl Sync {
    pub fn stop(&self) {
        if let Some(mut c) = self.child.lock().ok().and_then(|mut c| c.take()) {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

/// Stable per-install API key, kept next to Syncthing's own config.
fn api_key(dir: &std::path::Path) -> Result<String, String> {
    let f = dir.join("zinc-api.key");
    if let Ok(k) = fs::read_to_string(&f) {
        if k.trim().len() >= 32 {
            return Ok(k.trim().to_string());
        }
    }
    // Entropy from the OS-seeded hasher, the clock and the process id, hashed.
    use std::hash::{BuildHasher, Hasher};
    let mut h = Sha256::new();
    for _ in 0..4 {
        let mut s = std::collections::hash_map::RandomState::new().build_hasher();
        s.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
        h.update(s.finish().to_le_bytes());
    }
    h.update(std::process::id().to_le_bytes());
    let k = hex::encode(h.finalize());
    fs::write(&f, &k).map_err(|e| e.to_string())?;
    Ok(k)
}

fn free_port() -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

pub fn start(app: &AppHandle) -> Result<(), String> {
    let paths = app.state::<Paths>();
    let exe = app.path().resource_dir().map_err(|e| e.to_string())?.join("binaries").join("syncthing.exe");
    if !exe.exists() {
        return Err(format!("no se encontró Syncthing en {}", exe.display()));
    }
    let home = paths.data_dir.join("syncthing");
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let key = api_key(&home)?;
    let port = free_port()?;
    let mut cmd = Command::new(exe);
    cmd.arg("serve")
        .arg(format!("--home={}", home.display()))
        .arg(format!("--gui-address=127.0.0.1:{port}"))
        .arg(format!("--gui-apikey={key}"))
        .args(["--no-browser", "--no-restart", "--no-upgrade", "--no-console"])
        .arg(format!("--log-file={}", home.join("syncthing.log").display()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let child = cmd.spawn().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    kill_with_zinc(&child);
    let s = app.state::<Sync>();
    *s.child.lock().map_err(|e| e.to_string())? = Some(child);
    *s.port.lock().map_err(|e| e.to_string())? = port;
    *s.key.lock().map_err(|e| e.to_string())? = key;
    Ok(())
}

/// Puts Syncthing in a Job Object that dies with Zinc, so a crash or forced close never leaves it running.
/// The job handle is leaked on purpose: it must live as long as the process; Windows closes it on exit.
#[cfg(windows)]
fn kill_with_zinc(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::JobObjects::*;
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of_val(&info) as u32);
        AssignProcessToJobObject(job, child.as_raw_handle() as _);
    }
}

#[tauri::command]
pub async fn sync_api(state: State<'_, Sync>, method: String, path: String, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !path.starts_with("/rest/") || path.contains("..") {
        return Err("ruta de API no permitida".into());
    }
    let port = *state.port.lock().map_err(|e| e.to_string())?;
    let key = state.key.lock().map_err(|e| e.to_string())?.clone();
    if port == 0 {
        return Err("La sincronización no está en marcha".into());
    }
    let client = reqwest::Client::new();
    let url = format!("http://127.0.0.1:{port}{path}");
    let req = match method.as_str() {
        "GET" => client.get(&url),
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "PATCH" => client.patch(&url),
        "DELETE" => client.delete(&url),
        _ => return Err("método no permitido".into()),
    };
    let req = req.header("X-API-Key", key).timeout(std::time::Duration::from_secs(15));
    let req = if let Some(b) = body { req.json(&b) } else { req };
    let res = req.send().await.map_err(|e| format!("Syncthing no responde: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Syncthing {status}: {}", text.trim()));
    }
    Ok(serde_json::from_str(&text).unwrap_or(serde_json::Value::Null))
}
