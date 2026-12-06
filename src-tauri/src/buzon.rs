//! Team mailbox: one append-only JSONL per team at `.zinc/equipo/<id>/buzon.jsonl`.
//! The AIs write it with the `zinc-equipo` CLI (src/bin/zinc-equipo.rs); Zinc shows it to the user.
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

pub const ROLES: [&str; 4] = ["Coordinador", "Programador", "Revisor", "Organizador"];
pub const TIPOS: [&str; 4] = ["encargo", "entrega", "pregunta", "respuesta"];
const MAX_TEXTO: usize = 300;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Mensaje {
    pub id: String,
    pub ts: String,
    pub de: String,
    pub para: String,
    pub tipo: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ficha: Option<String>,
    pub texto: String,
    /// Id of the native Claude Code inbox message this copies (dedup); absent for `zinc-equipo` messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origen: Option<String>,
}

pub fn ruta(vault: &Path, equipo: &str) -> Result<PathBuf, String> {
    if equipo.is_empty() || equipo.len() > 64 || !equipo.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("equipo no válido: {equipo:?}"));
    }
    Ok(vault.join(".zinc").join("equipo").join(equipo).join("buzon.jsonl"))
}

/// The team id when `p` is a mailbox inside `vault` (for the watcher).
pub fn equipo_de(vault: &Path, p: &Path) -> Option<String> {
    let parts: Vec<_> = p.strip_prefix(vault).ok()?.components().collect();
    match parts.as_slice() {
        [Component::Normal(a), Component::Normal(b), Component::Normal(id), Component::Normal(f)]
            if *a == ".zinc" && *b == "equipo" && *f == "buzon.jsonl" => id.to_str().map(String::from),
        _ => None,
    }
}

pub fn rol(nombre: &str) -> Result<&'static str, String> {
    ROLES.into_iter().find(|r| r.eq_ignore_ascii_case(nombre.trim()))
        .ok_or_else(|| format!("rol no válido: {nombre:?} (usa {})", ROLES.join(", ")))
}

/// A teammate's name chosen by the coordinator («programador», «Programador-2», «revisor_a»): the role it starts
/// with, ignoring case and accents.
pub fn rol_de_nombre(nombre: &str) -> Result<&'static str, String> {
    let n: String = nombre.trim().to_lowercase().chars()
        .map(|c| match c { 'á' => 'a', 'é' => 'e', 'í' => 'i', 'ó' => 'o', 'ú' | 'ü' => 'u', c => c }).collect();
    ROLES.into_iter().find(|r| n.starts_with(&r.to_lowercase()))
        .ok_or_else(|| format!("rol no válido: {nombre:?} (usa {})", ROLES.join(", ")))
}

/// Only Markdown files directly inside `Tareas/` that exist.
fn ficha(vault: &Path, rel: &str) -> Result<String, String> {
    let name = rel.strip_prefix("Tareas/").ok_or("la ficha tiene que estar en Tareas/")?;
    if !name.ends_with(".md") || name.contains(['/', '\\', ':']) || name.starts_with('.') {
        return Err("la ficha tiene que ser un .md directo de Tareas/".into());
    }
    if !vault.join("Tareas").join(name).is_file() {
        return Err(format!("no existe la ficha {rel}"));
    }
    Ok(rel.to_string())
}

fn texto(t: &str) -> Result<String, String> {
    // Control characters (line breaks) would submit early when the message is pasted into a terminal.
    let t: String = t.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let t = t.trim();
    match t.chars().count() {
        0 => Err("el mensaje está vacío".into()),
        n if n > MAX_TEXTO => Err(format!("el mensaje tiene {n} caracteres; máximo {MAX_TEXTO}. Pon los detalles en la ficha")),
        _ => Ok(t.to_string()),
    }
}

pub fn enviar(vault: &Path, equipo: &str, de: &str, para: &str, tipo: &str, ficha_rel: Option<&str>, t: &str) -> Result<Mensaje, String> {
    let (de, para) = (rol(de)?, rol(para)?);
    let tipo = TIPOS.into_iter().find(|x| *x == tipo).ok_or_else(|| format!("tipo no válido: {tipo:?} (usa {})", TIPOS.join(", ")))?;
    let ficha = ficha_rel.map(|f| ficha(vault, f)).transpose()?;
    let texto = texto(t)?;
    anadir(&ruta(vault, equipo)?, |id| Mensaje { id, ts: ahora(), de: de.into(), para: para.into(), tipo: tipo.into(), ficha, texto, origen: None }).map(|(m, _)| m)
}

/// «libre» / «ocupado», addressed to Zinc: the dispatcher of phase 3 reads it.
pub fn estado(vault: &Path, equipo: &str, de: &str, valor: &str) -> Result<Mensaje, String> {
    let de = rol(de)?;
    if valor != "libre" && valor != "ocupado" {
        return Err("el estado es «libre» u «ocupado»".into());
    }
    anadir(&ruta(vault, equipo)?, |id| Mensaje { id, ts: ahora(), de: de.into(), para: "Zinc".into(), tipo: "estado".into(), ficha: None, texto: valor.into(), origen: None }).map(|(m, _)| m)
}

/// Appends under an exclusive lock so two AIs writing at once never share an id or interleave lines.
fn anadir(path: &Path, build: impl FnOnce(String) -> Mensaje) -> Result<(Mensaje, bool), String> {
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut file = OpenOptions::new().read(true).append(true).create(true).open(path).map_err(|e| e.to_string())?;
    file.lock().map_err(|e| e.to_string())?;
    let mut old = String::new();
    file.read_to_string(&mut old).map_err(|e| e.to_string())?;
    let m = build(format!("m{}", old.lines().filter(|l| !l.trim().is_empty()).count() + 1));
    if let Some(o) = &m.origen {
        if old.lines().filter_map(|l| serde_json::from_str::<Mensaje>(l).ok()).any(|x| x.origen.as_ref() == Some(o)) { return Ok((m, false)); }
    }
    let sep = if old.is_empty() || old.ends_with('\n') { "" } else { "\n" };
    let line = serde_json::to_string(&m).map_err(|e| e.to_string())?;
    file.write_all(format!("{sep}{line}\n").as_bytes()).map_err(|e| e.to_string())?;
    Ok((m, true))
}

/// Copies the plain messages of a native Claude Code inbox (`~/.claude/teams/<session>/inboxes/<recipient>.json`, a JSON
/// array the agent empties once read) into the team mailbox as tipo «chat», once each (by their `msg_id`/timestamp).
/// Protocol messages (idle, shutdown…), unknown names and unreadable JSON are skipped. Returns how many were copied.
pub fn importar_inbox(vault: &Path, equipo: &str, destinatario: &str, json: &str) -> usize {
    let (Ok(para), Ok(items)) = (rol_de_nombre(&destinatario.replace("team-lead", "Coordinador")), serde_json::from_str::<Vec<serde_json::Value>>(json)) else { return 0 };
    let Ok(path) = ruta(vault, equipo) else { return 0 };
    let mut n = 0;
    for it in items {
        let f = |k: &str| it.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let (from, text) = (f("from").replace("team-lead", "Coordinador"), f("text"));
        let origen = if f("msg_id").is_empty() { f("timestamp") + &from } else { f("msg_id") };
        let Ok(de) = rol_de_nombre(&from) else { continue };
        if (!f("type").is_empty() && f("type") != "message") || text.trim_start().starts_with('{') || origen.is_empty() { continue; }
        let texto: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).take(MAX_TEXTO).collect::<String>().trim().to_string();
        if texto.is_empty() { continue; }
        if anadir(&path, |id| Mensaje { id, ts: ahora(), de: de.into(), para: para.into(), tipo: "chat".into(), ficha: None, texto, origen: Some(origen) }).is_ok_and(|(_, nuevo)| nuevo) { n += 1; }
    }
    n
}

/// The Zinc team of a native session folder: Zinc starts the coordinator with `--session-id <team id>`, so the folder
/// is `session-<first 8 characters of the id>`. Only teams whose mailbox folder already exists.
pub fn equipo_de_sesion(vault: &Path, sesion: &str) -> Option<String> {
    let pre = sesion.strip_prefix("session-")?;
    if pre.len() != 8 { return None; }
    fs::read_dir(vault.join(".zinc").join("equipo")).ok()?.filter_map(|e| e.ok()?.file_name().into_string().ok())
        .find(|n| n.starts_with(pre) && n[pre.len()..].starts_with('-'))
}

/// `(session folder, recipient)` when `p` is `<teams>/<session>/inboxes/<recipient>.json`.
pub fn inbox_de(teams: &Path, p: &Path) -> Option<(String, String)> {
    let parts: Vec<_> = p.strip_prefix(teams).ok()?.components().collect();
    match parts.as_slice() {
        [Component::Normal(s), Component::Normal(i), Component::Normal(f)] if *i == "inboxes" => {
            let f = f.to_str()?.strip_suffix(".json")?;
            Some((s.to_str()?.into(), f.into()))
        }
        _ => None,
    }
}

/// Every well-formed message; a missing mailbox is an empty one. Broken lines are skipped.
pub fn leer(vault: &Path, equipo: &str) -> Result<Vec<Mensaje>, String> {
    let mut file = match fs::File::open(ruta(vault, equipo)?) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
    };
    // On Windows the writer's exclusive lock makes unlocked reads fail (error 33): wait for it instead.
    file.lock_shared().map_err(|e| e.to_string())?;
    let mut s = String::new();
    file.read_to_string(&mut s).map_err(|e| e.to_string())?;
    Ok(s.lines().filter_map(|l| serde_json::from_str(l).ok()).collect())
}

/// Current UTC time as `AAAA-MM-DDTHH:MM:SSZ`, without a date crate.
fn ahora() -> String {
    let s = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    iso(s)
}

fn iso(secs: u64) -> String {
    let (days, rem) = ((secs / 86_400) as i64, secs % 86_400);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

#[cfg(test)]
mod tests {
    #[test]
    fn teammate_names_map_to_their_role() {
        for (n, r) in [("programador", "Programador"), ("Programador-2", "Programador"), ("revisor_a", "Revisor"), ("ÓRGANIZADOR", "Organizador")] {
            assert_eq!(super::rol_de_nombre(n), Ok(r));
        }
        assert!(super::rol_de_nombre("ayudante").is_err());
        assert!(super::rol_de_nombre("").is_err());
    }

    use super::*;

    fn boveda(nombre: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("zinc-buzon-{nombre}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("Tareas")).unwrap();
        fs::write(dir.join("Tareas").join("X.md"), "---\ntipo: tarea\n---\n").unwrap();
        dir
    }

    #[test]
    fn iso_dates() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(iso(1_796_330_460), "2026-12-03T20:41:00Z");
    }

    #[test]
    fn sends_and_reads_in_order() {
        let v = boveda("ok");
        let a = enviar(&v, "e1", "coordinador", "Programador", "encargo", Some("Tareas/X.md"), "Haz X\nya").unwrap();
        let b = estado(&v, "e1", "Programador", "libre").unwrap();
        assert_eq!((a.id.as_str(), a.de.as_str(), a.texto.as_str()), ("m1", "Coordinador", "Haz X ya"));
        assert_eq!((b.id.as_str(), b.para.as_str(), b.tipo.as_str()), ("m2", "Zinc", "estado"));
        let raw = fs::read_to_string(ruta(&v, "e1").unwrap()).unwrap();
        assert!(raw.starts_with(r#"{"id":"m1","ts":""#) && raw.contains(r#""ficha":"Tareas/X.md""#), "{raw}");
        fs::write(ruta(&v, "e1").unwrap(), raw + "basura\n").unwrap();
        assert_eq!(leer(&v, "e1").unwrap(), vec![a, b]);
        assert_eq!(enviar(&v, "e1", "Revisor", "Coordinador", "entrega", None, "ok").unwrap().id, "m4");
        assert!(leer(&v, "otro").unwrap().is_empty());
        let _ = fs::remove_dir_all(&v);
    }

    #[test]
    fn rejects_invalid_input() {
        let v = boveda("mal");
        let send = |de: &str, para: &str, tipo: &str, ficha: Option<&str>, t: &str| enviar(&v, "e1", de, para, tipo, ficha, t);
        assert!(send("Jefe", "Programador", "encargo", None, "x").is_err());
        assert!(send("Coordinador", "Zinc", "encargo", None, "x").is_err());
        assert!(send("Coordinador", "Programador", "estado", None, "x").is_err());
        assert!(send("Coordinador", "Programador", "encargo", None, "  ").is_err());
        assert!(send("Coordinador", "Programador", "encargo", None, &"a".repeat(301)).is_err());
        assert!(send("Coordinador", "Programador", "encargo", None, &"ñ".repeat(300)).is_ok());
        for f in ["Notas/X.md", "Tareas/../CLAUDE.md", "Tareas/sub/X.md", "Tareas/X.txt", "Tareas/Y.md", "Tareas\\X.md"] {
            assert!(send("Coordinador", "Programador", "encargo", Some(f), "x").is_err(), "{f}");
        }
        assert!(estado(&v, "e1", "Programador", "dormido").is_err());
        for e in ["", "../x", "a/b", "a.b"] {
            assert!(ruta(&v, e).is_err(), "{e}");
        }
        let _ = fs::remove_dir_all(&v);
    }

    #[test]
    fn reads_while_others_write() {
        let v = boveda("hilos");
        let writers: Vec<_> = (0..4).map(|_| { let v = v.clone(); std::thread::spawn(move || {
            for _ in 0..25 { enviar(&v, "e1", "Revisor", "Coordinador", "entrega", None, "ok").unwrap(); }
        }) }).collect();
        let readers: Vec<_> = (0..2).map(|_| { let v = v.clone(); std::thread::spawn(move || {
            for _ in 0..50 { leer(&v, "e1").unwrap(); }
        }) }).collect();
        writers.into_iter().chain(readers).for_each(|t| t.join().unwrap());
        let ids: std::collections::HashSet<_> = leer(&v, "e1").unwrap().into_iter().map(|m| m.id).collect();
        assert_eq!(ids.len(), 100);
        let _ = fs::remove_dir_all(&v);
    }

    #[test]
    fn imports_native_inbox_once() {
        let v = boveda("inbox");
        let json = r#"[{"from":"Programador","text":"Listo\nel arreglo","timestamp":"2026-12-06T14:03:22.488Z","msg_id":"abc","type":"message","read":false},
            {"from":"Programador","text":"{\"type\":\"idle_notification\"}","timestamp":"t2","msg_id":"idle"},
            {"from":"extraño","text":"x","msg_id":"z"}]"#;
        assert_eq!(importar_inbox(&v, "e1", "team-lead", json), 1);
        assert_eq!(importar_inbox(&v, "e1", "team-lead", json), 0); // read again before the agent empties it
        assert_eq!(importar_inbox(&v, "e1", "team-lead", "[]"), 0);
        let m = leer(&v, "e1").unwrap();
        assert_eq!((m.len(), m[0].de.as_str(), m[0].para.as_str(), m[0].tipo.as_str(), m[0].texto.as_str()), (1, "Programador", "Coordinador", "chat", "Listo el arreglo"));
        fs::create_dir_all(v.join(".zinc/equipo/0767ed64-6d7d")).unwrap();
        assert_eq!(equipo_de_sesion(&v, "session-0767ed64").as_deref(), Some("0767ed64-6d7d"));
        assert_eq!(equipo_de_sesion(&v, "session-ffffffff"), None);
        let t = Path::new("C:/t");
        assert_eq!(inbox_de(t, Path::new("C:/t/session-1/inboxes/Revisor.json")), Some(("session-1".into(), "Revisor".into())));
        assert_eq!(inbox_de(t, Path::new("C:/t/session-1/config.json")), None);
        let _ = fs::remove_dir_all(&v);
    }

    #[test]
    fn watcher_spots_mailboxes() {
        let v = Path::new("C:/v");
        assert_eq!(equipo_de(v, Path::new("C:/v/.zinc/equipo/abc-1/buzon.jsonl")).as_deref(), Some("abc-1"));
        assert_eq!(equipo_de(v, Path::new("C:/v/.zinc/equipo/abc-1/otro.jsonl")), None);
        assert_eq!(equipo_de(v, Path::new("C:/v/Notas/buzon.jsonl")), None);
    }
}
