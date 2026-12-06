//! Local dictation with whisper.cpp. Nothing is bundled: Configuración → Voz downloads the official Windows binary
//! (ggml-org/whisper.cpp release b5907) and a ggml model (Hugging Face), each checked against a pinned SHA-256 and
//! size before use. The webview records the microphone and sends a 16 kHz WAV; the audio never leaves the PC.
use crate::files::Paths;
use base64::Engine;
use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;
use tauri::State;

pub(crate) struct Asset { pub url: &'static str, pub sha256: &'static str, pub size: u64 }

const BINARY: Asset = Asset {
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b", size: 9_168_428,
};

fn model(name: &str) -> Option<Asset> {
    match name {
        "base" => Some(Asset { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin", sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe", size: 147_951_465 }),
        "small" => Some(Asset { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin", sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b", size: 487_601_967 }),
        _ => None,
    }
}

const MAX_WAV: usize = 20 * 1024 * 1024;

pub(crate) fn dir(p: &Paths) -> PathBuf { p.data_dir.join("voice") }
fn cli(p: &Paths) -> PathBuf { dir(p).join("bin").join("whisper-cli.exe") }
fn model_file(p: &Paths, name: &str) -> PathBuf { dir(p).join(format!("ggml-{name}.bin")) }

/// Streams `a.url` into `dest`, hashing as it goes; the file only appears under its final name if size and hash match.
/// Any failure leaves no `.part` behind.
pub(crate) async fn download(a: &Asset, dest: &PathBuf) -> Result<(), String> {
    let tmp = dest.with_extension("part");
    let r = fetch(a, &tmp).await;
    if r.is_err() { let _ = std::fs::remove_file(&tmp); return r; }
    std::fs::rename(&tmp, dest).map_err(|e| { let _ = std::fs::remove_file(&tmp); e.to_string() })
}

async fn fetch(a: &Asset, tmp: &PathBuf) -> Result<(), String> {
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let r = client.get(a.url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("La descarga respondió {}", r.status())); }
    let mut f = std::fs::File::create(tmp).map_err(|e| e.to_string())?;
    let (mut h, mut n) = (Sha256::new(), 0u64);
    let mut s = r.bytes_stream();
    while let Some(c) = s.next().await {
        let c = c.map_err(|e| e.to_string())?;
        n += c.len() as u64;
        if n > a.size { return Err("El archivo descargado es más grande de lo esperado".into()); }
        h.update(&c);
        f.write_all(&c).map_err(|e| e.to_string())?;
    }
    drop(f);
    if !checks_out(n, &hex::encode(h.finalize()), a) { return Err("La huella del archivo descargado no coincide: descarga descartada".into()); }
    Ok(())
}

fn checks_out(size: u64, sha_hex: &str, a: &Asset) -> bool { size == a.size && sha_hex.eq_ignore_ascii_case(a.sha256) }

#[tauri::command]
pub fn voice_status(p: State<Paths>) -> Value {
    let models: Vec<&str> = ["base", "small"].into_iter().filter(|m| model_file(&p, m).exists()).collect();
    json!({ "binary": cli(&p).exists(), "models": models })
}

/// Downloads whisper.cpp (if missing) and the model. Only called after the user confirms in Configuración → Voz.
#[tauri::command]
pub async fn voice_install(p: State<'_, Paths>, model_name: String) -> Result<(), String> {
    let m = model(&model_name).ok_or("modelo no válido")?;
    let root = dir(&p);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if !cli(&p).exists() {
        let zip = root.join("whisper-bin-x64.zip");
        download(&BINARY, &zip).await?;
        // Extract into bin.tmp and rename only when whisper-cli.exe is there, so a half install never looks installed.
        let (tmp, bin) = (root.join("bin.tmp"), root.join("bin"));
        let _ = std::fs::remove_dir_all(&tmp);
        let mut c = Command::new(crate::proc::powershell());
        c.args(["-NoProfile", "-NonInteractive", "-Command", "Expand-Archive -LiteralPath $env:ZINC_ZIP -DestinationPath $env:ZINC_OUT -Force"]).env("ZINC_ZIP", &zip).env("ZINC_OUT", &tmp);
        let out = tauri::async_runtime::spawn_blocking(move || crate::proc::run_limited(c, Duration::from_secs(120))).await.map_err(|e| e.to_string())??;
        let _ = std::fs::remove_file(&zip);
        if !out.status.success() { let _ = std::fs::remove_dir_all(&tmp); return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
        // Releases nest the files in a Release/ folder: flatten so the DLLs sit next to whisper-cli.exe.
        if let Ok(rd) = std::fs::read_dir(tmp.join("Release")) { for e in rd.flatten() { let _ = std::fs::rename(e.path(), tmp.join(e.file_name())); } }
        if !tmp.join("whisper-cli.exe").exists() { let _ = std::fs::remove_dir_all(&tmp); return Err("El paquete de whisper.cpp no trae whisper-cli.exe".into()); }
        let _ = std::fs::remove_dir_all(&bin);
        std::fs::rename(&tmp, &bin).map_err(|e| e.to_string())?;
    }
    let dest = model_file(&p, &model_name);
    if !dest.exists() { download(&m, &dest).await?; }
    Ok(())
}

/// Text of whisper's stdout: blank lines and whisper's own markers ([BLANK_AUDIO], (música), *ruido*, ♪…) are dropped.
fn clean(out: &str) -> String {
    let marker = |l: &str| (l.starts_with('[') && l.ends_with(']')) || (l.starts_with('(') && l.ends_with(')')) || (l.starts_with('*') && l.ends_with('*')) || l.starts_with('♪');
    out.lines().map(str::trim).filter(|l| !l.is_empty() && !marker(l)).collect::<Vec<_>>().join(" ")
}

/// Deletes `dictado*.wav` files (the audio is only on disk while whisper reads it; these are leftovers).
fn sweep_wavs(dir: &std::path::Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n.starts_with("dictado") && n.ends_with(".wav") { let _ = std::fs::remove_file(e.path()); }
    }
}

#[tauri::command]
pub async fn voice_transcribe(p: State<'_, Paths>, wav_b64: String, model_name: String) -> Result<String, String> {
    model(&model_name).ok_or("modelo no válido")?;
    let wav = base64::engine::general_purpose::STANDARD.decode(wav_b64).map_err(|e| e.to_string())?;
    if wav.len() > MAX_WAV || !wav.starts_with(b"RIFF") { return Err("Audio no válido".into()); }
    let (exe, mfile) = (cli(&p), model_file(&p, &model_name));
    if !exe.exists() || !mfile.exists() { return Err("Falta descargar whisper.cpp en Configuración → Voz".into()); }
    let d = dir(&p);
    static SWEEP: std::sync::Once = std::sync::Once::new();
    SWEEP.call_once(|| sweep_wavs(&d)); // leftovers of a run that was killed half-way
    // One file per transcription: the Terminal's dictation, «Llamar» and the Voz view can overlap.
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let tmp = d.join(format!("dictado-{}-{}.wav", std::process::id(), SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst)));
    if let Err(e) = std::fs::write(&tmp, wav) { let _ = std::fs::remove_file(&tmp); return Err(e.to_string()); }
    let out = tauri::async_runtime::spawn_blocking(move || {
        let mut c = Command::new(exe);
        c.args(["-m"]).arg(mfile).args(["-l", "es", "-nt", "-np", "-f"]).arg(&tmp);
        let o = crate::proc::run_limited(c, Duration::from_secs(300));
        let _ = std::fs::remove_file(&tmp);
        o
    }).await.map_err(|e| e.to_string())??;
    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
    Ok(clean(&String::from_utf8_lossy(&out.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_hashes_are_well_formed() {
        for a in [BINARY, model("base").unwrap(), model("small").unwrap()] {
            assert!(a.url.starts_with("https://") && a.sha256.len() == 64 && a.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
        }
        assert!(model("large").is_none());
    }

    #[test]
    fn rejects_wrong_size_or_hash() {
        let a = model("base").unwrap();
        assert!(checks_out(a.size, a.sha256, &a));
        assert!(!checks_out(a.size - 1, a.sha256, &a));
        assert!(!checks_out(a.size, &hex::encode(Sha256::digest(b"otro")), &a));
    }

    #[test]
    fn sweep_removes_only_dictation_wavs() {
        let d = std::env::temp_dir().join(format!("zinc-sweep-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        for n in ["dictado.wav", "dictado-1-2.wav", "ggml-base.bin"] { std::fs::write(d.join(n), b"x").unwrap(); }
        sweep_wavs(&d);
        assert!(!d.join("dictado.wav").exists() && !d.join("dictado-1-2.wav").exists() && d.join("ggml-base.bin").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn joins_the_transcript() {
        assert_eq!(clean("  hola \n\n  qué tal\n"), "hola qué tal");
    }
}
