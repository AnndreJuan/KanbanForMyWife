pub mod db;
pub mod models;
pub mod notifications;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::db::Database;
use crate::models::{
    AppSettings, BoardData, CreateStageInput, CreateTaskInput, MoveTaskInput, Stage, Task,
    UpdateStageInput, UpdateTaskInput,
};

#[tauri::command]
fn get_board(db: tauri::State<'_, Database>) -> Result<BoardData, String> {
    db.get_board()
}

#[tauri::command]
fn create_stage(
    db: tauri::State<'_, Database>,
    input: CreateStageInput,
) -> Result<Stage, String> {
    db.create_stage(input)
}

#[tauri::command]
fn update_stage(
    db: tauri::State<'_, Database>,
    input: UpdateStageInput,
) -> Result<(), String> {
    db.update_stage(input)
}

#[tauri::command]
fn reorder_stages(
    db: tauri::State<'_, Database>,
    stage_ids: Vec<String>,
) -> Result<(), String> {
    db.reorder_stages(stage_ids)
}

#[tauri::command]
fn delete_stage(
    db: tauri::State<'_, Database>,
    id: String,
    fallback_stage_id: Option<String>,
) -> Result<(), String> {
    db.delete_stage(&id, fallback_stage_id)
}

#[tauri::command]
fn create_task(db: tauri::State<'_, Database>, input: CreateTaskInput) -> Result<Task, String> {
    db.create_task(input)
}

#[tauri::command]
fn update_task(db: tauri::State<'_, Database>, input: UpdateTaskInput) -> Result<Task, String> {
    db.update_task(input)
}

#[tauri::command]
fn delete_task(db: tauri::State<'_, Database>, id: String) -> Result<(), String> {
    db.delete_task(&id)
}

#[tauri::command]
fn move_task(db: tauri::State<'_, Database>, input: MoveTaskInput) -> Result<(), String> {
    db.move_task(input)
}

#[tauri::command]
fn snooze_reminder(
    db: tauri::State<'_, Database>,
    task_id: String,
    minutes: i64,
) -> Result<String, String> {
    db.snooze_task_reminder(&task_id, minutes)
}

#[tauri::command]
fn complete_task(db: tauri::State<'_, Database>, task_id: String) -> Result<(), String> {
    db.complete_task(&task_id)
}

#[tauri::command]
fn update_settings(
    db: tauri::State<'_, Database>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    db.update_settings(settings)
}

#[tauri::command]
fn test_notification(db: tauri::State<'_, Database>) -> Result<(), String> {
    let sound_enabled = db
        .get_settings()
        .map(|s| s.sound_enabled)
        .unwrap_or(true);
    notifications::send_windows_toast(
        "✨ Foco Kanban • Teste de Aviso",
        "Os avisos nativos do Windows estão funcionando perfeitamente!",
        sound_enabled,
    )
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn trigger_quick_add(app: &AppHandle) {
    show_main_window(app);
    let _ = app.emit("open-quick-add", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let database = Database::new().expect("Falha ao inicializar banco de dados local");

    tauri::Builder::default()
        .manage(database)
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        trigger_quick_add(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            // Register global shortcut Ctrl+Shift+N safely (do not crash if occupied)
            let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyN);
            if let Err(err) = app.global_shortcut().register(shortcut) {
                eprintln!("Aviso: não foi possível registrar o atalho global Ctrl+Shift+N: {err}");
            }

            // Build system tray menu
            let open_item =
                MenuItem::with_id(app, "open", "Abrir Foco Kanban", true, None::<&str>)?;
            let quick_add_item = MenuItem::with_id(
                app,
                "quick_add",
                "Nova Tarefa Rápida (Ctrl+Shift+N)",
                true,
                None::<&str>,
            )?;
            let test_toast_item =
                MenuItem::with_id(app, "test_toast", "Testar Aviso do Windows", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;

            let tray_menu =
                Menu::with_items(app, &[&open_item, &quick_add_item, &test_toast_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Foco Kanban")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "quick_add" => trigger_quick_add(app),
                    "test_toast" => {
                        let sound = app
                            .state::<Database>()
                            .get_settings()
                            .map(|s| s.sound_enabled)
                            .unwrap_or(true);
                        let _ = notifications::send_windows_toast(
                            "✨ Foco Kanban",
                            "Avisos ativos na bandeja do Windows.",
                            sound,
                        );
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            notifications::spawn_reminder_loop(app.handle().clone());

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let minimize_to_tray = window
                    .app_handle()
                    .state::<Database>()
                    .get_settings()
                    .map(|s| s.minimize_to_tray)
                    .unwrap_or(true);

                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_board,
            create_stage,
            update_stage,
            reorder_stages,
            delete_stage,
            create_task,
            update_task,
            delete_task,
            move_task,
            snooze_reminder,
            complete_task,
            update_settings,
            test_notification
        ])
        .run(tauri::generate_context!())
        .expect("Erro ao executar Foco Kanban");
}
