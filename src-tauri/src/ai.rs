//! Outbound HTTP for AI providers. The frontend names a provider and a relative path; the backend
//! picks the fixed base URL, injects the key from Credential Manager and never echoes it back.
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;

#[derive(Deserialize)]
pub struct AiRequest {
    pub provider: String,
    pub method: String,
    pub path: String,
    pub body: Option<serde_json::Value>,
    #[serde(default)]
    pub base_url: Option<String>,
}

#[derive(Serialize)]
pub struct AiResponse {
    pub status: u16,
    pub body: String,
}

struct Target {
    url: String,
    headers: Vec<(&'static str, String)>,
}

fn is_local(base: &str) -> bool {
    base.starts_with("http://localhost:") || base.starts_with("http://127.0.0.1:")
}

fn target(req: &AiRequest) -> Result<Target, String> {
    if !req.path.starts_with('/') || req.path.contains("..") || req.path.contains("://") {
        return Err("ruta de API inválida".into());
    }
    let key = |name: &str| -> Result<String, String> {
        crate::secrets::get(name)?.ok_or_else(|| format!("No hay clave API configurada para {}", req.provider))
    };
    Ok(match req.provider.as_str() {
        "gemini" => Target {
            url: format!("https://generativelanguage.googleapis.com{}", req.path),
            headers: vec![("x-goog-api-key", key("ai.gemini")?)],
        },
        "anthropic" => Target {
            url: format!("https://api.anthropic.com{}", req.path),
            headers: vec![("x-api-key", key("ai.anthropic")?), ("anthropic-version", "2023-06-01".into())],
        },
        "openai" => Target {
            url: format!("https://api.openai.com{}", req.path),
            headers: vec![("authorization", format!("Bearer {}", key("ai.openai")?))],
        },
        // Local providers only: refusing remote hosts keeps "modo privado" honest.
        "ollama" => {
            let base = req.base_url.clone().unwrap_or_else(|| "http://localhost:11434".into());
            if !is_local(&base) {
                return Err("Ollama solo puede apuntar a localhost".into());
            }
            Target { url: format!("{}{}", base.trim_end_matches('/'), req.path), headers: vec![] }
        }
        _ => return Err("proveedor desconocido".into()),
    })
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())
}

fn build(req: &AiRequest) -> Result<reqwest::RequestBuilder, String> {
    let t = target(req)?;
    let c = client()?;
    let mut rb = match req.method.as_str() {
        "GET" => c.get(&t.url),
        "POST" => c.post(&t.url),
        _ => return Err("método no permitido".into()),
    };
    for (k, v) in t.headers {
        rb = rb.header(k, v);
    }
    if let Some(b) = &req.body {
        rb = rb.json(b);
    }
    Ok(rb)
}

fn scrub(s: String) -> String {
    // Defence in depth: providers sometimes echo request headers in errors.
    let mut out = s;
    for name in ["ai.gemini", "ai.anthropic", "ai.openai"] {
        if let Ok(Some(k)) = crate::secrets::get(name) {
            if k.len() > 8 {
                out = out.replace(&k, "[clave oculta]");
            }
        }
    }
    out
}

#[tauri::command]
pub async fn ai_request(req: AiRequest) -> Result<AiResponse, String> {
    let resp = build(&req)?.send().await.map_err(|e| scrub(e.to_string()))?;
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(AiResponse { status, body: scrub(body) })
}

/// Streams raw response bytes (SSE or NDJSON) to the frontend; parsing stays in TypeScript.
#[tauri::command]
pub async fn ai_stream(req: AiRequest, on_chunk: Channel<String>) -> Result<u16, String> {
    let resp = build(&req)?.send().await.map_err(|e| scrub(e.to_string()))?;
    let status = resp.status().as_u16();
    if status >= 400 {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("HTTP {}: {}", status, scrub(body)));
    }
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        on_chunk.send(String::from_utf8_lossy(&bytes).into_owned()).map_err(|e| e.to_string())?;
    }
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn req(provider: &str, path: &str, base: Option<&str>) -> AiRequest {
        AiRequest { provider: provider.into(), method: "GET".into(), path: path.into(), body: None, base_url: base.map(Into::into) }
    }
    #[test]
    fn rejects_traversal_and_remote_ollama() {
        assert!(target(&req("ollama", "/../x", None)).is_err());
        assert!(target(&req("ollama", "https://evil", None)).is_err());
        assert!(target(&req("ollama", "/api/tags", Some("https://evil.example"))).is_err());
        assert_eq!(target(&req("ollama", "/api/tags", None)).unwrap().url, "http://localhost:11434/api/tags");
        assert!(target(&req("nope", "/x", None)).is_err());
    }
}
