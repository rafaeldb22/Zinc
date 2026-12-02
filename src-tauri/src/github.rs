//! GitHub view: the REST API with the user's own login (the `gh` CLI, or a token saved in Credential
//! Manager as `github_token`), and git on local clones so the AI can change a repo from the terminal.
//! The token never reaches the frontend; only api.github.com is reachable through `gh_api`.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

const MAX_BODY: usize = 5 * 1024 * 1024;

#[derive(Default)]
pub struct Gh {
    token: Mutex<Option<String>>,
}

fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// Runs a program and returns stdout, or stderr as the error. `ok_codes` lists exit codes that are not failures.
fn run(program: &str, args: &[&str], cwd: Option<&Path>, ok_codes: &[i32]) -> Result<String, String> {
    let mut c = command(program);
    c.args(args);
    if let Some(d) = cwd {
        c.current_dir(d);
    }
    let out: Output = match c.output() {
        Ok(o) => o,
        // GUI apps may start without the user's PATH: try the default gh install location.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && program == "gh" => {
            return run(r"C:\Program Files\GitHub CLI\gh.exe", args, cwd, ok_codes);
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(format!("No se encontró «{program}». ¿Está instalado?")),
        Err(e) => return Err(e.to_string()),
    };
    let code = out.status.code().unwrap_or(-1);
    if out.status.success() || ok_codes.contains(&code) {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { err })
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn token(state: &Gh) -> Result<String, String> {
    if let Some(t) = state.token.lock().map_err(|e| e.to_string())?.clone() {
        return Ok(t);
    }
    let t = match crate::secrets::get("github_token")? {
        Some(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => run("gh", &["auth", "token"], None, &[])
            .map(|s| s.trim().to_string())
            .ok()
            .filter(|s| !s.is_empty())
            .ok_or("NO_LOGIN")?,
    };
    *state.token.lock().map_err(|e| e.to_string())? = Some(t.clone());
    Ok(t)
}

/// API paths only: no scheme, host, traversal or whitespace, so requests can only go to api.github.com.
fn valid_api_path(path: &str) -> bool {
    path.starts_with('/') && !path.starts_with("//") && !path.contains("..") && !path.contains("://") && !path.chars().any(|c| c.is_whitespace() || c == '\\')
}

fn valid_full_name(s: &str) -> bool {
    let mut parts = s.split('/');
    let ok = |p: Option<&str>| p.is_some_and(|p| !p.is_empty() && p != "." && p != ".." && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

#[tauri::command]
pub async fn gh_api(state: State<'_, Gh>, method: String, path: String, body: Option<serde_json::Value>, raw: Option<bool>) -> Result<serde_json::Value, String> {
    if !valid_api_path(&path) {
        return Err("ruta de la API de GitHub no permitida".into());
    }
    let tok = token(&state)?;
    let client = reqwest::Client::new();
    let url = format!("https://api.github.com{path}");
    let req = match method.as_str() {
        "GET" => client.get(&url),
        "POST" => client.post(&url),
        "PATCH" => client.patch(&url),
        "PUT" => client.put(&url),
        _ => return Err("método no permitido".into()),
    };
    let raw = raw.unwrap_or(false);
    let req = req
        .bearer_auth(&tok)
        .header("User-Agent", "Zinc")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("Accept", if raw { "application/vnd.github.raw" } else { "application/vnd.github+json" })
        .timeout(std::time::Duration::from_secs(30));
    let req = if let Some(b) = body { req.json(&b) } else { req };
    let res = req.send().await.map_err(|e| format!("GitHub no responde: {e}"))?;
    let status = res.status();
    if status.as_u16() == 401 {
        *state.token.lock().map_err(|e| e.to_string())? = None;
        return Err("NO_LOGIN".into());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BODY {
        return Err("Archivo demasiado grande para mostrarlo".into());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v["message"].as_str().map(String::from)).unwrap_or(text);
        return Err(format!("GitHub {}: {msg}", status.as_u16()));
    }
    if raw {
        return Ok(serde_json::Value::String(text));
    }
    Ok(serde_json::from_str(&text).unwrap_or(serde_json::Value::Null))
}

/// Forgets the cached token (after `gh auth login` or saving a new one).
#[tauri::command]
pub fn gh_reset(state: State<'_, Gh>) -> Result<(), String> {
    *state.token.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

// ---------- local clones ----------

fn repo_dir(dir: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(dir);
    if !p.is_absolute() || !p.join(".git").exists() {
        return Err("No es una copia local de un repositorio".into());
    }
    Ok(p)
}

/// `owner/name` of the GitHub `origin` remote in a `.git/config`, lowercased.
fn origin_of(config: &str) -> Option<String> {
    let mut in_origin = false;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            in_origin = line == "[remote \"origin\"]";
        } else if in_origin && line.starts_with("url") {
            let url = line.split_once('=')?.1.trim();
            return github_repo_of(url);
        }
    }
    None
}

/// `owner/name` (lowercase) of a remote URL whose host is exactly github.com, in the forms git uses:
/// `https://github.com/o/n(.git)`, `ssh://git@github.com/o/n`, `git@github.com:o/n`.
fn github_repo_of(url: &str) -> Option<String> {
    let lower = url.to_ascii_lowercase();
    let rest = ["https://github.com/", "ssh://git@github.com/", "git@github.com:"]
        .iter()
        .find(|p| lower.starts_with(*p))
        .map(|p| &url[p.len()..])?;
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    valid_full_name(rest).then(|| rest.to_lowercase())
}

fn roots(app: &AppHandle) -> Vec<PathBuf> {
    let Ok(home) = app.path().home_dir() else { return vec![] };
    ["develop", "source/repos", "Documents/GitHub", "projects", "repos", "claude/proyectos", "claude/proyectos/clientes"]
        .iter()
        .map(|r| home.join(r))
        .collect()
}

/// Finds existing clones (one level deep in the usual project folders): `owner/name` (lowercase) → folder.
#[tauri::command]
pub async fn git_find_clones(app: AppHandle) -> Result<HashMap<String, String>, String> {
    let roots = roots(&app);
    blocking(move || {
        let mut found = HashMap::new();
        for root in roots {
            let Ok(entries) = std::fs::read_dir(&root) else { continue };
            for e in entries.flatten() {
                let Ok(cfg) = std::fs::read_to_string(e.path().join(".git").join("config")) else { continue };
                if let Some(name) = origin_of(&cfg) {
                    found.entry(name).or_insert_with(|| e.path().to_string_lossy().into_owned());
                }
            }
        }
        Ok(found)
    })
    .await
}

/// Clones `owner/name` into `~/develop/<name>` with the user's gh login and returns the folder.
#[tauri::command]
pub async fn git_clone(app: AppHandle, full_name: String) -> Result<String, String> {
    if !valid_full_name(&full_name) {
        return Err("Nombre de repositorio no válido".into());
    }
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    blocking(move || {
        let parent = home.join("develop");
        std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
        let name = full_name.split('/').nth(1).unwrap_or_default();
        let mut dest = parent.join(name);
        if dest.exists() {
            let same = std::fs::read_to_string(dest.join(".git").join("config")).ok().and_then(|c| origin_of(&c)) == Some(full_name.to_lowercase());
            if same {
                return Ok(dest.to_string_lossy().into_owned());
            }
            dest = parent.join(full_name.replace('/', "-")); // a different folder already uses that name
            if dest.exists() {
                return Err(format!("Ya existe {}", dest.display()));
            }
        }
        let d = dest.to_string_lossy().into_owned();
        run("gh", &["repo", "clone", &full_name, &d], None, &[])?;
        Ok(d)
    })
    .await
}

/// Overrides for the commands Zinc runs on its own (status every 2 s, diffs): a local `.git/config` could
/// otherwise make them start programs (fsmonitor, external diff, textconv) without the user doing anything.
const SAFE: [&str; 4] = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false"];

#[tauri::command]
pub async fn git_status(dir: String) -> Result<String, String> {
    let d = repo_dir(&dir)?;
    blocking(move || run("git", &[&SAFE[..], &["status", "--porcelain=v1", "-b", "-uall"]].concat(), Some(&d), &[])).await
}

#[tauri::command]
pub async fn git_diff(dir: String, file: String, untracked: bool) -> Result<String, String> {
    let d = repo_dir(&dir)?;
    if file.is_empty() || Path::new(&file).is_absolute() || file.contains("..") {
        return Err("Archivo no válido".into());
    }
    blocking(move || {
        if untracked {
            let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
            run("git", &[&SAFE[..], &["diff", "--no-ext-diff", "--no-textconv", "--no-index", "--", null, &file]].concat(), Some(&d), &[1]) // exit 1 = there are differences
        } else {
            run("git", &[&SAFE[..], &["diff", "--no-ext-diff", "--no-textconv", "HEAD", "--", &file]].concat(), Some(&d), &[])
        }
    })
    .await
}

#[tauri::command]
pub async fn git_commit(dir: String, message: String) -> Result<String, String> {
    let d = repo_dir(&dir)?;
    if message.trim().is_empty() {
        return Err("Escribe un mensaje para el commit".into());
    }
    blocking(move || {
        run("git", &["add", "-A"], Some(&d), &[])?;
        run("git", &["commit", "-m", message.trim()], Some(&d), &[])
    })
    .await
}

#[tauri::command]
pub async fn git_push(dir: String) -> Result<String, String> {
    let d = repo_dir(&dir)?;
    blocking(move || run("git", &["push", "-u", "origin", "HEAD"], Some(&d), &[])).await
}

#[tauri::command]
pub async fn git_pull(dir: String) -> Result<String, String> {
    let d = repo_dir(&dir)?;
    blocking(move || run("git", &["pull", "--ff-only"], Some(&d), &[])).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_paths_stay_on_github() {
        assert!(valid_api_path("/user/repos?per_page=100"));
        assert!(valid_api_path("/repos/a/b/contents/src%2Fmain.rs"));
        for bad in ["//evil.com/x", "https://evil.com", "/repos/../x", "/a b", "user", "/a\\b"] {
            assert!(!valid_api_path(bad), "{bad}");
        }
    }

    #[test]
    fn repo_names_and_origins() {
        assert!(valid_full_name("rafaeldb22/Zinc"));
        assert!(!valid_full_name("a/../b") && !valid_full_name("a") && !valid_full_name("a/b/c") && !valid_full_name("../b"));
        let cfg = "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = https://github.com/rafaeldb22/Zinc.git\n";
        assert_eq!(origin_of(cfg), Some("rafaeldb22/zinc".into()));
        assert_eq!(origin_of("[remote \"origin\"]\n url = git@github.com:a/b\n"), Some("a/b".into()));
        assert_eq!(origin_of("[remote \"upstream\"]\n url = https://github.com/a/b\n"), None);
        assert_eq!(origin_of("[remote \"origin\"]\n url = https://gitlab.com/a/b\n"), None);
        for spoof in ["https://evil.com/github.com/a/b", "https://github.com.evil.com/a/b", "https://evilgithub.com/a/b", "git@evil.com:github.com/a/b"] {
            assert_eq!(github_repo_of(spoof), None, "{spoof}");
        }
        assert_eq!(github_repo_of("ssh://git@github.com/a/b.git"), Some("a/b".into()));
        assert_eq!(github_repo_of("https://GitHub.com/A/B/"), Some("a/b".into()));
    }
}
