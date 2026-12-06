//! Weather for the Home card. Open-Meteo needs no key; the city is the one chosen in Settings (no GPS, no IP lookup).
//! The request goes out from Rust because the webview's CSP only allows `self`.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// City (lowercase) -> geocoding result, so each forecast refresh costs one request instead of two.
fn places() -> &'static Mutex<HashMap<String, Value>> {
    static P: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
    P.get_or_init(Default::default)
}

fn net_err(e: reqwest::Error) -> String {
    if e.is_connect() { "Sin conexión".into() } else if e.is_timeout() { "Open-Meteo no responde".into() } else { "No se pudo consultar Open-Meteo".into() }
}

async fn get(client: &reqwest::Client, url: &str, query: &[(&str, &str)]) -> Result<Value, String> {
    let r = client.get(url).query(query).send().await.map_err(net_err)?;
    if !r.status().is_success() { return Err(format!("Open-Meteo respondió {}", r.status())); }
    r.json().await.map_err(|_| "Respuesta inesperada de Open-Meteo".to_string())
}

/// Builds the card's payload; rejects a forecast without `current` or `daily.time`.
fn build(place: &Value, forecast: &Value, city: &str) -> Result<Value, String> {
    if !forecast["current"].is_object() || !forecast["daily"]["time"].is_array() { return Err("Respuesta inesperada de Open-Meteo".into()); }
    let name = place["name"].as_str().unwrap_or(city);
    let region = [place["admin1"].as_str(), place["country"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(", ");
    Ok(json!({ "name": name, "region": region, "current": forecast["current"], "daily": forecast["daily"] }))
}

#[tauri::command]
pub async fn weather_get(city: String) -> Result<Value, String> {
    let city = city.trim();
    if city.is_empty() || city.len() > 80 { return Err("Ciudad no válida".into()); }
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let key = city.to_lowercase();
    let cached = places().lock().unwrap().get(&key).cloned();
    let place = match cached {
        Some(p) => p,
        None => {
            let geo = get(&client, "https://geocoding-api.open-meteo.com/v1/search", &[("name", city), ("count", "1"), ("language", "es")]).await?;
            let p = geo["results"].get(0).cloned().ok_or_else(|| format!("No encuentro «{city}»"))?;
            places().lock().unwrap().insert(key, p.clone());
            p
        }
    };
    let (lat, lon) = (place["latitude"].to_string(), place["longitude"].to_string());
    let f = get(&client, "https://api.open-meteo.com/v1/forecast", &[
        ("latitude", &lat), ("longitude", &lon), ("current", "temperature_2m,weather_code,wind_speed_10m"),
        ("daily", "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max"), ("timezone", "auto"), ("forecast_days", "4"),
    ]).await?;
    build(&place, &f, city)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_a_forecast_without_current_or_daily() {
        assert!(build(&json!({}), &json!({ "error": true }), "X").is_err());
        assert!(build(&json!({}), &json!({ "current": {}, "daily": {} }), "X").is_err());
    }

    #[test]
    fn falls_back_to_the_typed_city_and_adds_region() {
        let f = json!({ "current": {}, "daily": { "time": [] } });
        assert_eq!(build(&json!({ "admin1": "Madrid", "country": "España" }), &f, "Madrid").unwrap()["name"], "Madrid");
        assert_eq!(build(&json!({ "name": "Gijón", "admin1": "Asturias", "country": "España" }), &f, "gijon").unwrap()["region"], "Asturias, España");
    }
}
