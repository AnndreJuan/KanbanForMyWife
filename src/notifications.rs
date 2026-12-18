use std::time::Duration as StdDuration;

use chrono::Local;
use tauri::{AppHandle, Emitter, Manager};
use tauri_winrt_notification::{Duration, Sound, Toast};

use crate::db::Database;
use crate::models::ReminderEventPayload;

pub fn send_windows_toast(title: &str, body: &str, sound_enabled: bool) -> Result<(), String> {
    let mut toast = Toast::new(Toast::POWERSHELL_APP_ID)
        .title(title)
        .text1(body)
        .duration(Duration::Long);

    if sound_enabled {
        toast = toast.sound(Some(Sound::Reminder));
    } else {
        toast = toast.sound(None);
    }

    toast
        .show()
        .map_err(|e| format!("Erro ao exibir notificação do Windows: {e}"))
}

fn priority_label_pt(priority: &str) -> &'static str {
    match priority {
        "urgent" => "Urgente",
        "high" => "Alta",
        "low" => "Baixa",
        _ => "Média",
    }
}

pub fn spawn_reminder_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(StdDuration::from_secs(10));
        loop {
            interval.tick().await;

            let db = app.state::<Database>();
            let now_minute = Local::now().format("%Y-%m-%dT%H:%M").to_string();

            let sound_enabled = db
                .get_settings()
                .map(|s| s.sound_enabled)
                .unwrap_or(true);

            let due_items = match db.get_due_reminders(&now_minute) {
                Ok(items) => items,
                Err(err) => {
                    eprintln!("Erro ao verificar lembretes: {err}");
                    continue;
                }
            };

            for (task, stage_name) in due_items {
                let title = format!("⏰ Lembrete • {}", task.title);
                let body = format!(
                    "Estágio: {} • Prioridade: {}",
                    stage_name,
                    priority_label_pt(&task.priority)
                );

                if let Err(err) = send_windows_toast(&title, &body, sound_enabled) {
                    eprintln!("{err}");
                }

                if let Err(err) = db.mark_reminder_sent(&task.id) {
                    eprintln!("Erro ao marcar lembrete enviado: {err}");
                }

                let payload = ReminderEventPayload {
                    task_id: task.id,
                    title: task.title,
                    stage_name,
                    priority: task.priority,
                    reminder_at: task.reminder_at.unwrap_or(now_minute.clone()),
                };
                let _ = app.emit("reminder-fired", payload);
            }
        }
    });
}
