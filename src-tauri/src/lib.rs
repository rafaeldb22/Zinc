mod ai;
mod db;
mod files;
mod secrets;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let paths = files::resolve(app.handle())?;
            let conn = db::open(&paths.db())?;
            app.manage(db::Db(Mutex::new(Some(conn))));
            app.manage(paths);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db::db_query,
            db::db_execute,
            db::db_batch,
            secrets::secret_set,
            secrets::secret_has,
            secrets::secret_delete,
            ai::ai_request,
            ai::ai_stream,
            files::data_info,
            files::set_data_dir,
            files::file_import,
            files::file_read_text,
            files::file_read_base64,
            files::file_abs,
            files::file_delete,
            files::dir_scan,
            files::ext_read_text,
            files::ext_resolve,
            files::file_write_text,
            files::url_fetch,
            files::backup_create,
            files::backup_verify,
            files::backup_restore,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Zinc");
}
