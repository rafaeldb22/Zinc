mod access;
mod ai;
mod awake;
mod db;
mod files;
mod github;
mod proc;
mod pty;
mod secrets;
mod sync;
mod vault;
mod team;
mod permissions;
mod piper;
mod ollama;
mod voice;
pub mod buzon;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager, WindowEvent};

/// When true, closing the window hides it to the tray so local automations keep running.
/// Opt-in from Settings → Automatizaciones; off by default.
pub struct Resident(pub AtomicBool);

#[tauri::command]
fn set_resident(state: tauri::State<Resident>, on: bool) {
    state.0.store(on, Ordering::Relaxed);
}

/// Closing Zinc: the frontend first publishes this computer's data for the other one (`zinc-closing`)
/// and then calls `quit_app`. If it does not answer within 8 s, Zinc quits anyway.
fn request_quit(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    if app.emit("zinc-closing", true).is_err() {
        app.exit(0);
        return;
    }
    let h = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(8));
        h.exit(0);
    });
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Tray entry that turns the open microphone off; enabled only while «Llamar» / «Ok Jarvis» is listening.
struct MicItem(MenuItem<tauri::Wry>);

/// The page tells the tray whether the microphone is open (a permanent indicator even with the window hidden).
#[tauri::command]
fn set_mic_indicator(app: tauri::AppHandle, item: tauri::State<MicItem>, on: bool) {
    let _ = item.0.set_enabled(on);
    let _ = item.0.set_text(if on { "Micrófono abierto: apagar" } else { "Micrófono apagado" });
    if let Some(t) = app.tray_by_id("zinc") { let _ = t.set_tooltip(Some(if on { "Zinc · micrófono abierto" } else { "Zinc" })); }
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let paths = files::resolve(app.handle())?;
            let conn = db::open(&paths.db())?;
            let config_dir = app.path().app_config_dir()?;
            app.manage(access::Access::load(&config_dir, &paths.data_dir));
            app.manage(db::Db(Mutex::new(Some(conn))));
            let vault_dir = paths.vault();
            app.manage(paths);
            app.manage(Resident(AtomicBool::new(false)));
            app.manage(pty::Ptys::default());
            app.manage(awake::Awake::default());
            awake::start(app.handle());
            permissions::allow_microphone(app.handle());
            app.manage(github::Gh::default());
            app.manage(sync::Sync::default());
            app.manage(vault::VaultWatch(Mutex::new(vault::watch(app.handle(), vault_dir).ok())));
            if let Err(e) = sync::start(app.handle()) {
                eprintln!("sincronización desactivada: {e}");
            }

            let open = MenuItem::with_id(app, "open", "Abrir Zinc", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let mic = MenuItem::with_id(app, "mic", "Micrófono apagado", false, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &mic, &quit])?;
            app.manage(MicItem(mic));
            TrayIconBuilder::with_id("zinc")
                .icon(app.default_window_icon().cloned().ok_or("sin icono")?)
                .tooltip("Zinc")
                .menu(&menu)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "mic" => { let _ = app.emit("zinc-mic-off", ()); }
                    "quit" => request_quit(app),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if window.app_handle().state::<Resident>().0.load(Ordering::Relaxed) {
                    let _ = window.hide();
                    let _ = window.app_handle().emit("zinc-closing", false); // stays in the tray: publish, don't quit
                } else {
                    request_quit(window.app_handle());
                }
            }
            WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => access::on_drop(window.app_handle(), paths),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            set_resident,
            quit_app,
            set_mic_indicator,
            awake::set_keep_awake,
            awake::open_power_options,
            voice::voice_status,
            voice::voice_install,
            voice::voice_transcribe,
            ollama::ollama_status,
            ollama::ollama_start,
            piper::voice_piper_status,
            piper::voice_piper_install,
            piper::voice_piper_speak,
            vault::vault_dir,
            vault::vault_list,
            vault::vault_read,
            vault::vault_write,
            vault::vault_delete,
            vault::vault_asset_import,
            vault::vault_asset_write,
            vault::vault_asset_read,
            team::team_deliver,
            team::team_mailbox,
            team::team_cli,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            pty::codex_models,
            pty::ai_limits,
            sync::sync_api,
            github::gh_api,
            github::gh_reset,
            github::git_find_clones,
            github::git_clone,
            github::git_status,
            github::git_diff,
            github::git_commit,
            github::git_push,
            github::git_pull,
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
            files::state_dirs,
            files::state_export,
            files::state_import,
            files::state_read,
            files::state_write,
        ])
        .build(tauri::generate_context!())
        .expect("error al iniciar Zinc")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                app.state::<sync::Sync>().stop();
                app.state::<pty::Ptys>().kill_all();
                app.state::<awake::Awake>().release();
            }
        });
}
