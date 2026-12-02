//! SQLite access. The frontend owns the schema (versioned migrations in `src/core/db/migrations.ts`)
//! and talks to one serialized connection through three commands. Every statement is parameterized.
use rusqlite::{params_from_iter, types::Value, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value as Json};
use std::path::Path;
use std::sync::Mutex;

pub struct Db(pub Mutex<Option<Connection>>);

#[derive(Deserialize)]
pub struct Stmt {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Json>,
}

#[derive(Serialize)]
pub struct ExecResult {
    pub changes: usize,
    #[serde(rename = "lastInsertRowid")]
    pub last_insert_rowid: i64,
}

pub fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn to_sql(v: &Json) -> Result<Value, String> {
    Ok(match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(*b as i64),
        Json::Number(n) => match n.as_i64() {
            Some(i) => Value::Integer(i),
            None => Value::Real(n.as_f64().ok_or("número inválido")?),
        },
        Json::String(s) => Value::Text(s.clone()),
        _ => return Err("parámetro SQL no soportado (usa JSON.stringify para objetos)".into()),
    })
}

fn from_sql(v: rusqlite::types::ValueRef) -> Json {
    use rusqlite::types::ValueRef::*;
    match v {
        Null => Json::Null,
        Integer(i) => Json::Number(i.into()),
        Real(f) => Number::from_f64(f).map(Json::Number).unwrap_or(Json::Null),
        Text(t) => Json::String(String::from_utf8_lossy(t).into_owned()),
        Blob(b) => Json::String(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b)),
    }
}

fn params(p: &[Json]) -> Result<Vec<Value>, String> {
    p.iter().map(to_sql).collect()
}

pub fn query(conn: &Connection, sql: &str, p: &[Json]) -> Result<Vec<Map<String, Json>>, String> {
    let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let rows = stmt
        .query_map(params_from_iter(params(p)?), |row| {
            let mut m = Map::new();
            for (i, n) in names.iter().enumerate() {
                m.insert(n.clone(), from_sql(row.get_ref(i)?));
            }
            Ok(m)
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

pub fn execute(conn: &Connection, sql: &str, p: &[Json]) -> Result<ExecResult, String> {
    let values = params(p)?;
    let changes = conn
        .prepare_cached(sql)
        .and_then(|mut s| s.execute(params_from_iter(values)))
        .map_err(|e| e.to_string())?;
    Ok(ExecResult { changes, last_insert_rowid: conn.last_insert_rowid() })
}

pub fn with<T>(db: &Db, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
    let mut guard = db.0.lock().map_err(|_| "base de datos bloqueada")?;
    let conn = guard.as_mut().ok_or("base de datos no abierta")?;
    f(conn)
}

#[tauri::command]
pub fn db_query(db: tauri::State<Db>, sql: String, params: Vec<Json>) -> Result<Vec<Map<String, Json>>, String> {
    with(&db, |c| query(c, &sql, &params))
}

#[tauri::command]
pub fn db_execute(db: tauri::State<Db>, sql: String, params: Vec<Json>) -> Result<ExecResult, String> {
    with(&db, |c| execute(c, &sql, &params))
}

/// Runs all statements in one transaction; any failure rolls everything back.
#[tauri::command]
pub fn db_batch(db: tauri::State<Db>, stmts: Vec<Stmt>) -> Result<Vec<ExecResult>, String> {
    with(&db, |c| {
        let tx = c.transaction().map_err(|e| e.to_string())?;
        let mut out = Vec::with_capacity(stmts.len());
        for s in &stmts {
            if s.params.is_empty() && s.sql.contains(';') {
                tx.execute_batch(&s.sql).map_err(|e| e.to_string())?;
                out.push(ExecResult { changes: 0, last_insert_rowid: 0 });
            } else {
                out.push(execute(&tx, &s.sql, &s.params)?);
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(out)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_and_fts5() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("create table t(a, b); create virtual table f using fts5(x);").unwrap();
        execute(&c, "insert into t values(?, ?)", &[Json::from(1), Json::from("hola")]).unwrap();
        let r = query(&c, "select a, b from t", &[]).unwrap();
        assert_eq!(r[0]["b"], Json::from("hola"));
        assert!(execute(&c, "insert into t values(?, ?)", &[Json::from(1), serde_json::json!({})]).is_err());
    }
}
