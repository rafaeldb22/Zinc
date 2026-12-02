mod access;
mod ai;
mod db;
mod files;
mod secrets;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WindowEvent};

/// When true, closing the window hides it to the tray so local automations keep running.
/// Opt-in from Settings → Automatizaciones; off by default.
pub struct Resident(pub AtomicBool);

#[tauri::command]
fn set_resident(state: tauri::State<Resident>, on: bool) {
    state.0.store(on, Ordering::Relaxed);
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let paths = files::resolve(app.handle())?;
            let conn = db::open(&paths.db())?;
            let config_dir = app.path().app_config_dir()?;
            app.manage(access::Access::load(&config_dir, &paths.data_dir));
            app.manage(db::Db(Mutex::new(Some(conn))));
            app.manage(paths);
            app.manage(Resident(AtomicBool::new(false)));

            let open = MenuItem::with_id(app, "open", "Abrir Zinc", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().cloned().ok_or("sin icono")?)
                .tooltip("Zinc")
                .menu(&menu)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if window.app_handle().state::<Resident>().0.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => access::on_drop(window.app_handle(), paths),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            set_resident,
            access::pick_files,
            access::pick_folder,
            access::pick_save,
            access::revoke_folder,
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
            files::picked_read_text,
            files::file_write_text,
            files::url_fetch,
            files::backup_create,
            files::backup_verify,
            files::backup_restore,
            files::backup_list,
            files::backup_delete,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Zinc");
}
