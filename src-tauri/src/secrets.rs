//! API keys and tokens live in Windows Credential Manager. There is deliberately no command that
//! returns a secret to the frontend: only `ai.rs` / `http.rs` read them, inside the backend.
const SERVICE: &str = "app.zinc.desktop";

fn valid_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 64 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.') {
        return Err("nombre de secreto inválido".into());
    }
    Ok(())
}

pub fn get(name: &str) -> Result<Option<String>, String> {
    valid_name(name)?;
    let entry = keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(p) => Ok(Some(p)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    valid_name(&name)?;
    if value.trim().is_empty() {
        return Err("el valor está vacío".into());
    }
    keyring::Entry::new(SERVICE, &name)
        .and_then(|e| e.set_password(value.trim()))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_has(name: String) -> Result<bool, String> {
    Ok(get(&name)?.is_some())
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    valid_name(&name)?;
    match keyring::Entry::new(SERVICE, &name).and_then(|e| e.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_bad_names() {
        assert!(super::valid_name("ai.gemini").is_ok());
        assert!(super::valid_name("../x").is_err());
        assert!(super::valid_name("").is_err());
    }
}
