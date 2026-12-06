//! Local speech with Piper (rhasspy/piper, MIT): a neural voice that runs on this PC, nothing leaves it. Like whisper in
//! `voice.rs`, nothing is bundled: Configuración → Voz downloads the official Windows release and ONE Spanish voice
//! (es_ES davefx, medium) from Hugging Face, each checked against a pinned SHA-256 and size. The text goes to Piper through
//! stdin (never the command line); the WAV is written to a temporary file that is read and deleted right away.
use crate::files::Paths;
use crate::voice::{dir as voice_dir, download, Asset};
use base64::Engine;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};
use tauri::State;

const BINARY: Asset = Asset {
    url: "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip",
    sha256: "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea", size: 22_477_236,
};
// Pinned to the v1.0.0 tag of the voices repository: that release of Piper cannot read the newer config files (multi-character phonemes).
const VOICE_ONNX: Asset = Asset {
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx",
    sha256: "6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917", size: 63_201_294,
};
const VOICE_JSON: Asset = Asset {
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json",
    sha256: "0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842", size: 4_817,
};
const MAX_TEXT: usize = 3000;
const MAX_WAV: u64 = 50 * 1024 * 1024;
static N: AtomicU64 = AtomicU64::new(0);
static INSTALLING: AtomicBool = AtomicBool::new(false);
static RUNNING: AtomicUsize = AtomicUsize::new(0);
const MAX_PIPERS: usize = 2; // each piper.exe takes ~100 MB: more than two at once only piles up when the user cuts and restarts readings

/// Frees its slot when dropped, even on an early return or a panic.
struct Slot(&'static AtomicUsize);
impl Drop for Slot { fn drop(&mut self) { self.0.fetch_sub(1, Ordering::SeqCst); } }
struct Installing;
impl Drop for Installing { fn drop(&mut self) { INSTALLING.store(false, Ordering::SeqCst); } }

/// Waits (up to 15 s) for one of the MAX_PIPERS slots.
fn take_slot() -> Result<Slot, String> {
    let end = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        if RUNNING.fetch_add(1, Ordering::SeqCst) < MAX_PIPERS { return Ok(Slot(&RUNNING)); }
        RUNNING.fetch_sub(1, Ordering::SeqCst);
        if std::time::Instant::now() >= end { return Err("Piper está ocupado".into()); }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn dir(p: &Paths) -> PathBuf { voice_dir(p).join("piper") }
fn exe(p: &Paths) -> PathBuf { dir(p).join("bin").join("piper.exe") }
fn onnx(p: &Paths) -> PathBuf { dir(p).join("es_ES-davefx-medium.onnx") }
fn config(p: &Paths) -> PathBuf { dir(p).join("es_ES-davefx-medium.onnx.json") }
fn tmp_dir(p: &Paths) -> PathBuf { dir(p).join("tmp") }

fn installed(p: &Paths) -> bool { exe(p).exists() && onnx(p).exists() && config(p).exists() }

#[tauri::command]
pub fn voice_piper_status(p: State<Paths>) -> Value {
    json!({ "installed": installed(&p), "voice": "es_ES-davefx-medium" })
}

/// Downloads Piper and the voice. Only called after the user confirms in the UI (it shows the size first).
#[tauri::command]
pub async fn voice_piper_install(p: State<'_, Paths>) -> Result<(), String> {
    if INSTALLING.swap(true, Ordering::SeqCst) { return Err("Ya hay una descarga de Piper en curso".into()); }
    let _installing = Installing;
    let root = dir(&p);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if !exe(&p).exists() {
        let zip = root.join("piper.zip");
        download(&BINARY, &zip).await?;
        // Extract into bin.tmp and rename only when piper.exe is there, so a half install never looks installed.
        let (tmp, bin) = (root.join("bin.tmp"), root.join("bin"));
        let _ = std::fs::remove_dir_all(&tmp);
        let mut c = Command::new(crate::proc::powershell());
        c.args(["-NoProfile", "-NonInteractive", "-Command", "Expand-Archive -LiteralPath $env:ZINC_ZIP -DestinationPath $env:ZINC_OUT -Force"]).env("ZINC_ZIP", &zip).env("ZINC_OUT", &tmp);
        let out = tauri::async_runtime::spawn_blocking(move || crate::proc::run_limited(c, Duration::from_secs(120))).await.map_err(|e| e.to_string())??;
        let _ = std::fs::remove_file(&zip);
        if !out.status.success() { let _ = std::fs::remove_dir_all(&tmp); return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
        // The release nests everything in a piper/ folder.
        let inner = tmp.join("piper");
        if !inner.join("piper.exe").exists() { let _ = std::fs::remove_dir_all(&tmp); return Err("El paquete de Piper no trae piper.exe".into()); }
        let _ = std::fs::remove_dir_all(&bin);
        std::fs::rename(&inner, &bin).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&tmp);
    }
    if !onnx(&p).exists() { download(&VOICE_ONNX, &onnx(&p)).await?; }
    if !config(&p).exists() { download(&VOICE_JSON, &config(&p)).await?; }
    Ok(())
}

/// What Piper may read: no control characters (a line break would make a second sentence of silence), at most MAX_TEXT chars.
fn clean_text(text: &str) -> Result<String, String> {
    let t: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() { return Err("No hay texto que leer".into()); }
    if t.chars().count() > MAX_TEXT { return Err("El texto es demasiado largo para leerlo de una vez".into()); }
    Ok(t)
}

/// Speed 0.5x to 2x as Piper's phoneme length (longer = slower).
fn length_scale(speed: f64) -> String { format!("{:.2}", 1.0 / if speed.is_finite() { speed.clamp(0.5, 2.0) } else { 1.0 }) }

fn sweep_old_wavs(dir: &PathBuf) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|d| d > Duration::from_secs(600));
        if old && e.path().extension().is_some_and(|x| x == "wav") { let _ = std::fs::remove_file(e.path()); }
    }
}

/// Synthesises `text` and returns the WAV as base64 (the webview plays it).
#[tauri::command]
pub async fn voice_piper_speak(p: State<'_, Paths>, text: String, speed: f64) -> Result<String, String> {
    if !installed(&p) { return Err("Falta descargar Piper en Configuración → Voz".into()); }
    let text = clean_text(&text)?;
    let (exe, model, cfg, tmp) = (exe(&p), onnx(&p), config(&p), tmp_dir(&p));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    sweep_old_wavs(&tmp);
    let wav = tmp.join(format!("{}-{}.wav", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let wav2 = wav.clone();
    let scale = length_scale(speed);
    let out = tauri::async_runtime::spawn_blocking(move || {
        let _slot = take_slot()?;
        let bin = exe.parent().map(PathBuf::from).unwrap_or_default();
        let mut c = Command::new(&exe);
        c.current_dir(&bin).arg("-m").arg(&model).arg("-c").arg(&cfg).arg("-f").arg(&wav2).arg("--length_scale").arg(scale).arg("--espeak_data").arg(bin.join("espeak-ng-data")).arg("-q");
        crate::proc::run_limited_input(c, Duration::from_secs(60), Some(format!("{text}\n").into_bytes()))
    }).await.map_err(|e| e.to_string())?;
    let read = || -> Result<Vec<u8>, String> {
        let out = out.as_ref().map_err(|e| e.clone())?;
        if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
        if std::fs::metadata(&wav).map(|m| m.len()).unwrap_or(0) > MAX_WAV { return Err("El audio es demasiado grande".into()); }
        std::fs::read(&wav).map_err(|e| e.to_string())
    };
    let r = read();
    let _ = std::fs::remove_file(&wav); // always, success or not
    let bytes = r?;
    if !bytes.starts_with(b"RIFF") { return Err("Piper no devolvió audio".into()); }
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_assets_come_from_the_official_places_and_are_well_formed() {
        for a in [BINARY, VOICE_ONNX, VOICE_JSON] {
            assert!(a.url.starts_with("https://github.com/rhasspy/piper/releases/download/") || a.url.starts_with("https://huggingface.co/rhasspy/piper-voices/resolve/"));
            assert!(a.sha256.len() == 64 && a.sha256.bytes().all(|b| b.is_ascii_hexdigit()) && a.size > 0);
        }
    }

    #[test]
    fn text_is_cleaned_and_limited() {
        assert_eq!(clean_text("  hola\r\n\x1b[Aqué\ttal ").unwrap(), "hola [Aqué tal");
        assert!(clean_text(" \n ").is_err());
        assert!(clean_text(&"a".repeat(MAX_TEXT + 1)).is_err());
        assert!(clean_text(&"a".repeat(MAX_TEXT)).is_ok());
    }

    #[test]
    fn slots_are_limited_and_released() {
        let a = take_slot().unwrap();
        let b = take_slot().unwrap();
        assert_eq!(RUNNING.load(Ordering::SeqCst), 2);
        drop(a);
        assert!(take_slot().is_ok());
        drop(b);
    }

    #[test]
    fn speed_maps_to_length_scale_within_limits() {
        assert_eq!(length_scale(1.0), "1.00");
        assert_eq!(length_scale(2.0), "0.50");
        assert_eq!(length_scale(0.1), "2.00");
        assert_eq!(length_scale(9.0), "0.50");
        assert_eq!(length_scale(f64::NAN), "1.00");
        assert_eq!(length_scale(f64::INFINITY), "1.00");
    }
}
