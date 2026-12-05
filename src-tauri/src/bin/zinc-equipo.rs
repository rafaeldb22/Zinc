//! `zinc-equipo`: the AIs of a team write and read their mailbox with this CLI (no MCP, no fixed tokens per turn).
use std::path::PathBuf;
use zinc_lib::buzon;

const AYUDA: &str = "Uso:
  zinc-equipo enviar --para ROL --tipo TIPO [--ficha Tareas/X.md] \"texto\"
  zinc-equipo estado libre|ocupado [--hook]
  zinc-equipo leer [--para ROL | --todos]
Opciones comunes: --de ROL (o ZINC_ROL), --equipo ID (o ZINC_EQUIPO), --boveda RUTA (o ZINC_BOVEDA; si no, la carpeta actual).
--hook: lee de la entrada el JSON de un hook de Claude Code; en TeammateIdle el rol es el de teammate_name («Programador-2» → Programador); sale con 0 aunque falle.
Roles: Coordinador, Programador, Revisor, Organizador. Tipos: encargo, entrega, pregunta, respuesta. Texto: hasta 300 caracteres.";

fn main() {
    if let Err(e) = run(std::env::args().skip(1).collect()) {
        eprintln!("zinc-equipo: {e}");
        // A failing hook must not disturb the Claude session: warn on stderr and exit 0.
        if !std::env::args().any(|a| a == "--hook") { std::process::exit(1) }
    }
}

fn run(args: Vec<String>) -> Result<(), String> {
    let (cmd, rest) = args.split_first().ok_or(AYUDA)?;
    let mut opts = std::collections::HashMap::new();
    let mut free = vec![];
    let mut it = rest.iter();
    while let Some(a) = it.next() {
        match a.strip_prefix("--") {
            Some(k @ ("todos" | "hook")) => { opts.insert(k, String::new()); }
            Some(k @ ("para" | "tipo" | "ficha" | "de" | "equipo" | "boveda")) => {
                opts.insert(k, it.next().ok_or(format!("falta el valor de --{k}"))?.clone());
            }
            Some(k) => return Err(format!("opción desconocida --{k}\n{AYUDA}")),
            None => free.push(a.as_str()),
        }
    }
    let opt = |k: &str, env: &str| opts.get(k).cloned().or_else(|| std::env::var(env).ok()).filter(|v| !v.is_empty());
    let equipo = opt("equipo", "ZINC_EQUIPO").ok_or("falta el equipo: --equipo o ZINC_EQUIPO")?;
    let vault = opt("boveda", "ZINC_BOVEDA").map(PathBuf::from).unwrap_or(std::env::current_dir().map_err(|e| e.to_string())?);
    // In-process Agent Teams share one environment: a teammate's role comes from its TeammateIdle hook input.
    let hook: serde_json::Value = if opts.contains_key("hook") { serde_json::from_str(std::io::read_to_string(std::io::stdin()).map_err(|e| e.to_string())?.trim_start_matches('\u{feff}')).map_err(|e| format!("entrada del hook no válida: {e}"))? } else { serde_json::Value::Null };
    let de = || match hook["teammate_name"].as_str().filter(|v| !v.is_empty()) {
        Some(n) => buzon::rol_de_nombre(n).map(String::from),
        None => opt("de", "ZINC_ROL").ok_or("falta tu rol: --de o ZINC_ROL".into()),
    };
    let quiet = opts.contains_key("hook"); // Claude parses a hook's stdout as JSON: stay silent.
    let print = |m: &buzon::Mensaje| if !quiet { println!("{}", serde_json::to_string(m).unwrap_or_default()) };
    match (cmd.as_str(), free.as_slice()) {
        ("enviar", [texto]) => print(&buzon::enviar(&vault, &equipo, &de()?, opts.get("para").ok_or("falta --para")?,
            opts.get("tipo").ok_or("falta --tipo")?, opts.get("ficha").map(String::as_str), texto)?),
        // Codex `notify` appends its turn's JSON as the last argument. Its first turn also fires one for the internal
        // thread that names the session, often before the real turn ends: that one is not «libre».
        ("estado", [_, j]) if es_titulo(j) => {}
        ("estado", [valor] | [valor, _]) if free.get(1).is_none_or(|j| j.starts_with('{')) => print(&buzon::estado(&vault, &equipo, &de()?, valor)?),
        ("leer", []) => {
            let para = if opts.contains_key("todos") { None } else { Some(buzon::rol(&opts.get("para").cloned().map_or_else(de, Ok)?)?) };
            buzon::leer(&vault, &equipo)?.iter().filter(|m| para.is_none_or(|p| m.para == p)).for_each(print);
        }
        _ => return Err(AYUDA.into()),
    }
    Ok(())
}

/// The notify of Codex's title thread: its answer is `{"title":"…"}` (Codex 0.174).
/// shortcut: matches that answer's shape; if Codex changes it, a spurious «libre» comes back (one early delivery).
fn es_titulo(notify: &str) -> bool {
    let v: serde_json::Value = serde_json::from_str(notify).unwrap_or_default();
    v["last-assistant-message"].as_str().and_then(|m| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(m).ok())
        .is_some_and(|m| m.len() == 1 && m.contains_key("title"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn ignores_codex_title_thread() {
        assert!(super::es_titulo(r#"{"type":"agent-turn-complete","last-assistant-message":"{\"title\":\"Di hola\"}"}"#));
        assert!(!super::es_titulo(r#"{"type":"agent-turn-complete","last-assistant-message":"hola"}"#));
        assert!(!super::es_titulo(r#"{"type":"agent-turn-complete"}"#));
    }
}
