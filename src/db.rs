use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use chrono::{Duration as ChronoDuration, Local};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::models::{
    AppSettings, BoardData, CreateStageInput, CreateTaskInput, MoveTaskInput, Stage, Subtask,
    SubtaskInput, Task, UpdateStageInput, UpdateTaskInput,
};

pub struct Database {
    conn: Mutex<Connection>,
    db_path: PathBuf,
}

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn normalize_opt_str(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let trimmed = s.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn normalize_priority(p: Option<String>) -> String {
    match p.as_deref().map(str::trim) {
        Some("low" | "medium" | "high" | "urgent") => p.unwrap().trim().to_string(),
        _ => "medium".to_string(),
    }
}

impl Database {
    pub fn new() -> Result<Self, String> {
        let base_dir = dirs::data_dir()
            .ok_or_else(|| "Não foi possível localizar a pasta AppData do Windows.".to_string())?;
        let app_dir = base_dir.join("FocoKanban");
        std::fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Falha ao criar pasta de dados: {e}"))?;
        let db_path = app_dir.join("foco_kanban.db");

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Falha ao abrir banco SQLite: {e}"))?;

        let db = Self {
            conn: Mutex::new(conn),
            db_path,
        };
        db.init()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn new_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Falha ao criar banco em memória: {e}"))?;
        let db = Self {
            conn: Mutex::new(conn),
            db_path: PathBuf::from(":memory:"),
        };
        db.init()?;
        Ok(db)
    }

    fn init(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS stages (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                icon TEXT NOT NULL,
                position INTEGER NOT NULL,
                is_done INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                priority TEXT NOT NULL DEFAULT 'medium',
                tags TEXT NOT NULL DEFAULT '[]',
                due_at TEXT,
                reminder_at TEXT,
                reminder_sent INTEGER NOT NULL DEFAULT 0,
                position INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS subtasks (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0,
                position INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Falha ao inicializar tabelas: {e}"))?;

        let stage_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM stages", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;

        if stage_count == 0 {
            Self::seed_initial_data(&conn)?;
        }

        Ok(())
    }

    fn seed_initial_data(conn: &Connection) -> Result<(), String> {
        let now = now_iso();
        let todo_id = Uuid::new_v4().to_string();
        let doing_id = Uuid::new_v4().to_string();
        let waiting_id = Uuid::new_v4().to_string();
        let done_id = Uuid::new_v4().to_string();

        let default_stages = [
            (&todo_id, "A Fazer", "#6366F1", "📥", 0, 0),
            (&doing_id, "Em Andamento", "#F59E0B", "⚡", 1, 0),
            (&waiting_id, "Aguardando", "#8B5CF6", "👀", 2, 0),
            (&done_id, "Concluído", "#10B981", "✅", 3, 1),
        ];

        for (id, name, color, icon, pos, is_done) in default_stages {
            conn.execute(
                "INSERT INTO stages (id, name, color, icon, position, is_done, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, name, color, icon, pos, is_done, now],
            )
            .map_err(|e| e.to_string())?;
        }

        let t1 = Uuid::new_v4().to_string();
        let t2 = Uuid::new_v4().to_string();
        let t3 = Uuid::new_v4().to_string();

        conn.execute(
            "INSERT INTO tasks (id, stage_id, title, description, priority, tags, due_at, reminder_at, reminder_sent, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, 0, 0, ?7, ?7)",
            params![
                t1,
                todo_id,
                "Organizar prioridades da semana",
                "Clique neste card para editar detalhes, definir um horário de aviso no Windows ou adicionar subtarefas.",
                "high",
                serde_json::to_string(&vec!["Planejamento", "Rotina"]).unwrap(),
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO subtasks (id, task_id, title, done, position) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), t1, "Revisar pendências urgentes", 1, 0],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO subtasks (id, task_id, title, done, position) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), t1, "Definir horário dos lembretes", 0, 1],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO tasks (id, stage_id, title, description, priority, tags, due_at, reminder_at, reminder_sent, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, 0, 0, ?7, ?7)",
            params![
                t2,
                doing_id,
                "Dica: use Ctrl+Shift+N de qualquer lugar",
                "Mesmo com o app minimizado na bandeja do sistema, o atalho rápido abre a criação instantânea de tarefas.",
                "medium",
                serde_json::to_string(&vec!["Atalho"]).unwrap(),
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO tasks (id, stage_id, title, description, priority, tags, due_at, reminder_at, reminder_sent, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, 0, 0, ?7, ?7)",
            params![
                t3,
                done_id,
                "Personalizar estágios do quadro",
                "Você pode criar novas colunas, mudar cores/ícones ou reordenar conforme o fluxo do seu trabalho.",
                "low",
                serde_json::to_string(&vec!["Dica"]).unwrap(),
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        let defaults = AppSettings::default();
        Self::save_settings_inner(conn, &defaults)?;

        Ok(())
    }

    fn load_settings_inner(conn: &Connection) -> Result<AppSettings, String> {
        let mut settings = AppSettings::default();
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;

        for row in rows {
            let (key, val) = row.map_err(|e| e.to_string())?;
            match key.as_str() {
                "theme" => settings.theme = val,
                "minimize_to_tray" => settings.minimize_to_tray = val == "true",
                "sound_enabled" => settings.sound_enabled = val == "true",
                "global_shortcut" => settings.global_shortcut = val,
                _ => {}
            }
        }
        Ok(settings)
    }

    fn save_settings_inner(conn: &Connection, settings: &AppSettings) -> Result<(), String> {
        let pairs = [
            ("theme", settings.theme.clone()),
            ("minimize_to_tray", settings.minimize_to_tray.to_string()),
            ("sound_enabled", settings.sound_enabled.to_string()),
            ("global_shortcut", settings.global_shortcut.clone()),
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![k, v],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::load_settings_inner(&conn)
    }

    pub fn update_settings(&self, settings: AppSettings) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::save_settings_inner(&conn, &settings)?;
        Ok(settings)
    }

    fn load_subtasks_map(conn: &Connection) -> Result<HashMap<String, Vec<Subtask>>, String> {
        let mut map: HashMap<String, Vec<Subtask>> = HashMap::new();
        let mut stmt = conn
            .prepare("SELECT id, task_id, title, done, position FROM subtasks ORDER BY position ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Subtask {
                    id: row.get(0)?,
                    task_id: row.get(1)?,
                    title: row.get(2)?,
                    done: row.get::<_, i32>(3)? != 0,
                    position: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?;

        for row in rows {
            let sub = row.map_err(|e| e.to_string())?;
            map.entry(sub.task_id.clone()).or_default().push(sub);
        }
        Ok(map)
    }

    fn row_to_task(row: &rusqlite::Row<'_>, subtasks_map: &mut HashMap<String, Vec<Subtask>>) -> rusqlite::Result<Task> {
        let id: String = row.get(0)?;
        let tags_json: String = row.get(5)?;
        let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
        let subtasks = subtasks_map.remove(&id).unwrap_or_default();

        Ok(Task {
            id,
            stage_id: row.get(1)?,
            title: row.get(2)?,
            description: row.get(3)?,
            priority: row.get(4)?,
            tags,
            due_at: row.get(6)?,
            reminder_at: row.get(7)?,
            reminder_sent: row.get::<_, i32>(8)? != 0,
            position: row.get(9)?,
            created_at: row.get(10)?,
            updated_at: row.get(11)?,
            subtasks,
        })
    }

    pub fn get_board(&self) -> Result<BoardData, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let mut stage_stmt = conn
            .prepare(
                "SELECT id, name, color, icon, position, is_done, created_at
                 FROM stages ORDER BY position ASC",
            )
            .map_err(|e| e.to_string())?;
        let stages = stage_stmt
            .query_map([], |row| {
                Ok(Stage {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    icon: row.get(3)?,
                    position: row.get(4)?,
                    is_done: row.get::<_, i32>(5)? != 0,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let mut subtasks_map = Self::load_subtasks_map(&conn)?;
        let mut task_stmt = conn
            .prepare(
                "SELECT id, stage_id, title, description, priority, tags, due_at, reminder_at,
                        reminder_sent, position, created_at, updated_at
                 FROM tasks ORDER BY position ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let mut tasks = Vec::new();
        let mut rows = task_stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            tasks.push(Self::row_to_task(row, &mut subtasks_map).map_err(|e| e.to_string())?);
        }

        let settings = Self::load_settings_inner(&conn)?;

        Ok(BoardData {
            stages,
            tasks,
            settings,
            db_path: self.db_path.to_string_lossy().to_string(),
        })
    }

    pub fn create_stage(&self, input: CreateStageInput) -> Result<Stage, String> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err("O nome do estágio não pode ficar vazio.".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let max_pos: i32 = conn
            .query_row(
                "SELECT COALESCE(MAX(position), -1) FROM stages",
                [],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let stage = Stage {
            id: Uuid::new_v4().to_string(),
            name,
            color: if input.color.trim().is_empty() {
                "#6366F1".to_string()
            } else {
                input.color.trim().to_string()
            },
            icon: if input.icon.trim().is_empty() {
                "📌".to_string()
            } else {
                input.icon.trim().to_string()
            },
            position: max_pos + 1,
            is_done: input.is_done,
            created_at: now_iso(),
        };

        conn.execute(
            "INSERT INTO stages (id, name, color, icon, position, is_done, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                stage.id,
                stage.name,
                stage.color,
                stage.icon,
                stage.position,
                if stage.is_done { 1 } else { 0 },
                stage.created_at
            ],
        )
        .map_err(|e| e.to_string())?;

        Ok(stage)
    }

    pub fn update_stage(&self, input: UpdateStageInput) -> Result<(), String> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err("O nome do estágio não pode ficar vazio.".to_string());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE stages SET name = ?1, color = ?2, icon = ?3, is_done = ?4 WHERE id = ?5",
            params![
                name,
                input.color.trim(),
                input.icon.trim(),
                if input.is_done { 1 } else { 0 },
                input.id
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn reorder_stages(&self, stage_ids: Vec<String>) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for (idx, id) in stage_ids.iter().enumerate() {
            tx.execute(
                "UPDATE stages SET position = ?1 WHERE id = ?2",
                params![idx as i32, id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_stage(&self, id: &str, fallback_stage_id: Option<String>) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let stage_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM stages", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if stage_count <= 1 {
            return Err("Você precisa manter pelo menos um estágio no quadro.".to_string());
        }

        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if let Some(target_id) = fallback_stage_id.filter(|t| t != id) {
            let max_pos: i32 = tx
                .query_row(
                    "SELECT COALESCE(MAX(position), -1) FROM tasks WHERE stage_id = ?1",
                    params![target_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;

            let mut stmt = tx
                .prepare("SELECT id FROM tasks WHERE stage_id = ?1 ORDER BY position ASC")
                .map_err(|e| e.to_string())?;
            let task_ids: Vec<String> = stmt
                .query_map(params![id], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(stmt);

            for (idx, task_id) in task_ids.iter().enumerate() {
                tx.execute(
                    "UPDATE tasks SET stage_id = ?1, position = ?2 WHERE id = ?3",
                    params![target_id, max_pos + 1 + idx as i32, task_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        tx.execute("DELETE FROM stages WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;

        // Reindex remaining stages cleanly
        let mut stmt = tx
            .prepare("SELECT id FROM stages ORDER BY position ASC")
            .map_err(|e| e.to_string())?;
        let remaining: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);

        for (idx, sid) in remaining.iter().enumerate() {
            tx.execute(
                "UPDATE stages SET position = ?1 WHERE id = ?2",
                params![idx as i32, sid],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    fn replace_subtasks(
        tx: &rusqlite::Transaction<'_>,
        task_id: &str,
        subtasks: &[SubtaskInput],
    ) -> Result<Vec<Subtask>, String> {
        tx.execute("DELETE FROM subtasks WHERE task_id = ?1", params![task_id])
            .map_err(|e| e.to_string())?;

        let mut saved = Vec::new();
        for (idx, item) in subtasks.iter().enumerate() {
            let title = item.title.trim().to_string();
            if title.is_empty() {
                continue;
            }
            let sub = Subtask {
                id: item
                    .id
                    .as_ref()
                    .filter(|s| !s.trim().is_empty())
                    .cloned()
                    .unwrap_or_else(|| Uuid::new_v4().to_string()),
                task_id: task_id.to_string(),
                title,
                done: item.done,
                position: idx as i32,
            };
            tx.execute(
                "INSERT INTO subtasks (id, task_id, title, done, position)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    sub.id,
                    sub.task_id,
                    sub.title,
                    if sub.done { 1 } else { 0 },
                    sub.position
                ],
            )
            .map_err(|e| e.to_string())?;
            saved.push(sub);
        }
        Ok(saved)
    }

    pub fn create_task(&self, input: CreateTaskInput) -> Result<Task, String> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err("O título da tarefa não pode ficar vazio.".to_string());
        }

        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let max_pos: i32 = tx
            .query_row(
                "SELECT COALESCE(MAX(position), -1) FROM tasks WHERE stage_id = ?1",
                params![input.stage_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;

        let now = now_iso();
        let id = Uuid::new_v4().to_string();
        let priority = normalize_priority(input.priority);
        let tags: Vec<String> = input
            .tags
            .unwrap_or_default()
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        let tags_json = serde_json::to_string(&tags).map_err(|e| e.to_string())?;
        let due_at = normalize_opt_str(input.due_at);
        let reminder_at = normalize_opt_str(input.reminder_at);
        let description = input.description.unwrap_or_default().trim().to_string();

        tx.execute(
            "INSERT INTO tasks (id, stage_id, title, description, priority, tags, due_at, reminder_at, reminder_sent, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?10)",
            params![
                id,
                input.stage_id,
                title,
                description,
                priority,
                tags_json,
                due_at,
                reminder_at,
                max_pos + 1,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        let subtasks = Self::replace_subtasks(&tx, &id, &input.subtasks.unwrap_or_default())?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(Task {
            id,
            stage_id: input.stage_id,
            title,
            description,
            priority,
            tags,
            due_at,
            reminder_at,
            reminder_sent: false,
            position: max_pos + 1,
            created_at: now.clone(),
            updated_at: now,
            subtasks,
        })
    }

    pub fn update_task(&self, input: UpdateTaskInput) -> Result<Task, String> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err("O título da tarefa não pode ficar vazio.".to_string());
        }

        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let (old_stage_id, old_reminder_at, old_sent, old_pos, created_at): (
            String,
            Option<String>,
            i32,
            i32,
            String,
        ) = tx
            .query_row(
                "SELECT stage_id, reminder_at, reminder_sent, position, created_at
                 FROM tasks WHERE id = ?1",
                params![input.id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(|_| "Tarefa não encontrada.".to_string())?;

        let due_at = normalize_opt_str(input.due_at);
        let reminder_at = normalize_opt_str(input.reminder_at);
        let reminder_sent = if reminder_at != old_reminder_at {
            0
        } else {
            old_sent
        };

        let position = if old_stage_id != input.stage_id {
            let max_pos: i32 = tx
                .query_row(
                    "SELECT COALESCE(MAX(position), -1) FROM tasks WHERE stage_id = ?1",
                    params![input.stage_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            max_pos + 1
        } else {
            old_pos
        };

        let now = now_iso();
        let priority = normalize_priority(Some(input.priority));
        let tags: Vec<String> = input
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        let tags_json = serde_json::to_string(&tags).map_err(|e| e.to_string())?;
        let description = input.description.trim().to_string();

        tx.execute(
            "UPDATE tasks
             SET stage_id = ?1, title = ?2, description = ?3, priority = ?4, tags = ?5,
                 due_at = ?6, reminder_at = ?7, reminder_sent = ?8, position = ?9, updated_at = ?10
             WHERE id = ?11",
            params![
                input.stage_id,
                title,
                description,
                priority,
                tags_json,
                due_at,
                reminder_at,
                reminder_sent,
                position,
                now,
                input.id
            ],
        )
        .map_err(|e| e.to_string())?;

        let subtasks = Self::replace_subtasks(&tx, &input.id, &input.subtasks)?;
        tx.commit().map_err(|e| e.to_string())?;

        Ok(Task {
            id: input.id,
            stage_id: input.stage_id,
            title,
            description,
            priority,
            tags,
            due_at,
            reminder_at,
            reminder_sent: reminder_sent != 0,
            position,
            created_at,
            updated_at: now,
            subtasks,
        })
    }

    pub fn delete_task(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn move_task(&self, input: MoveTaskInput) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let source_stage_id: String = tx
            .query_row(
                "SELECT stage_id FROM tasks WHERE id = ?1",
                params![input.task_id],
                |row| row.get(0),
            )
            .map_err(|_| "Tarefa não encontrada.".to_string())?;

        if source_stage_id == input.target_stage_id {
            let mut stmt = tx
                .prepare("SELECT id FROM tasks WHERE stage_id = ?1 ORDER BY position ASC")
                .map_err(|e| e.to_string())?;
            let mut ids: Vec<String> = stmt
                .query_map(params![source_stage_id], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(stmt);

            ids.retain(|id| id != &input.task_id);
            let idx = (input.target_position.max(0) as usize).min(ids.len());
            ids.insert(idx, input.task_id.clone());

            let now = now_iso();
            for (pos, id) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE tasks SET position = ?1, updated_at = ?2 WHERE id = ?3",
                    params![pos as i32, now, id],
                )
                .map_err(|e| e.to_string())?;
            }
        } else {
            // Reindex source stage without task
            let mut src_stmt = tx
                .prepare("SELECT id FROM tasks WHERE stage_id = ?1 ORDER BY position ASC")
                .map_err(|e| e.to_string())?;
            let mut src_ids: Vec<String> = src_stmt
                .query_map(params![source_stage_id], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(src_stmt);

            src_ids.retain(|id| id != &input.task_id);
            for (pos, id) in src_ids.iter().enumerate() {
                tx.execute(
                    "UPDATE tasks SET position = ?1 WHERE id = ?2",
                    params![pos as i32, id],
                )
                .map_err(|e| e.to_string())?;
            }

            // Insert into target stage
            let mut dst_stmt = tx
                .prepare("SELECT id FROM tasks WHERE stage_id = ?1 ORDER BY position ASC")
                .map_err(|e| e.to_string())?;
            let mut dst_ids: Vec<String> = dst_stmt
                .query_map(params![input.target_stage_id], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            drop(dst_stmt);

            dst_ids.retain(|id| id != &input.task_id);
            let idx = (input.target_position.max(0) as usize).min(dst_ids.len());
            dst_ids.insert(idx, input.task_id.clone());

            let now = now_iso();
            for (pos, id) in dst_ids.iter().enumerate() {
                tx.execute(
                    "UPDATE tasks SET stage_id = ?1, position = ?2, updated_at = ?3 WHERE id = ?4",
                    params![input.target_stage_id, pos as i32, now, id],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn snooze_task_reminder(&self, task_id: &str, minutes: i64) -> Result<String, String> {
        let next_time = (Local::now() + ChronoDuration::minutes(minutes))
            .format("%Y-%m-%dT%H:%M")
            .to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE tasks SET reminder_at = ?1, reminder_sent = 0, updated_at = ?2 WHERE id = ?3",
            params![next_time, now_iso(), task_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(next_time)
    }

    pub fn complete_task(&self, task_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let done_stage_id: Option<String> = conn
            .query_row(
                "SELECT id FROM stages WHERE is_done = 1 ORDER BY position ASC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(target_stage_id) = done_stage_id {
            let max_pos: i32 = conn
                .query_row(
                    "SELECT COALESCE(MAX(position), -1) FROM tasks WHERE stage_id = ?1",
                    params![target_stage_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE tasks SET stage_id = ?1, position = ?2, reminder_sent = 1, updated_at = ?3 WHERE id = ?4",
                params![target_stage_id, max_pos + 1, now_iso(), task_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE tasks SET reminder_sent = 1, updated_at = ?1 WHERE id = ?2",
                params![now_iso(), task_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn get_due_reminders(&self, now_minute_iso: &str) -> Result<Vec<(Task, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut subtasks_map = Self::load_subtasks_map(&conn)?;
        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.stage_id, t.title, t.description, t.priority, t.tags,
                        t.due_at, t.reminder_at, t.reminder_sent, t.position, t.created_at, t.updated_at,
                        s.name
                 FROM tasks t
                 INNER JOIN stages s ON s.id = t.stage_id
                 WHERE t.reminder_at IS NOT NULL
                   AND t.reminder_at != ''
                   AND substr(t.reminder_at, 1, 16) <= ?1
                   AND t.reminder_sent = 0
                   AND s.is_done = 0
                 ORDER BY t.reminder_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let mut results = Vec::new();
        let mut rows = stmt.query(params![now_minute_iso]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let stage_name: String = row.get(12).map_err(|e| e.to_string())?;
            let task = Self::row_to_task(row, &mut subtasks_map).map_err(|e| e.to_string())?;
            results.push((task, stage_name));
        }
        Ok(results)
    }

    pub fn mark_reminder_sent(&self, task_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE tasks SET reminder_sent = 1 WHERE id = ?1",
            params![task_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_default_stages_and_tasks() {
        let db = Database::new_in_memory().unwrap();
        let board = db.get_board().unwrap();
        assert_eq!(board.stages.len(), 4);
        assert_eq!(board.stages[0].name, "A Fazer");
        assert!(board.stages[3].is_done);
        assert_eq!(board.tasks.len(), 3);
    }

    #[test]
    fn stage_crud_and_reorder() {
        let db = Database::new_in_memory().unwrap();
        let created = db
            .create_stage(CreateStageInput {
                name: "Revisão".to_string(),
                color: "#EC4899".to_string(),
                icon: "🔍".to_string(),
                is_done: false,
            })
            .unwrap();

        let board = db.get_board().unwrap();
        assert_eq!(board.stages.len(), 5);

        let mut ids: Vec<String> = board.stages.iter().map(|s| s.id.clone()).collect();
        ids.swap(0, 4);
        db.reorder_stages(ids.clone()).unwrap();

        let reordered = db.get_board().unwrap();
        assert_eq!(reordered.stages[0].id, created.id);

        db.update_stage(UpdateStageInput {
            id: created.id.clone(),
            name: "Revisão Final".to_string(),
            color: "#14B8A6".to_string(),
            icon: "✨".to_string(),
            is_done: false,
        })
        .unwrap();
        let updated = db.get_board().unwrap();
        assert_eq!(updated.stages[0].name, "Revisão Final");

        db.delete_stage(&created.id, None).unwrap();
        assert_eq!(db.get_board().unwrap().stages.len(), 4);
    }

    #[test]
    fn task_create_move_and_reminders() {
        let db = Database::new_in_memory().unwrap();
        let board = db.get_board().unwrap();
        let todo_id = board.stages[0].id.clone();
        let doing_id = board.stages[1].id.clone();

        let task = db
            .create_task(CreateTaskInput {
                stage_id: todo_id.clone(),
                title: "Enviar relatório mensal".to_string(),
                description: Some("Fechar planilha antes das 17h".to_string()),
                priority: Some("urgent".to_string()),
                tags: Some(vec!["Financeiro".to_string()]),
                due_at: Some("2026-12-14T17:00".to_string()),
                reminder_at: Some("2026-12-14T16:30".to_string()),
                subtasks: Some(vec![SubtaskInput {
                    id: None,
                    title: "Conferir totais".to_string(),
                    done: false,
                }]),
            })
            .unwrap();

        assert_eq!(task.subtasks.len(), 1);
        assert_eq!(task.priority, "urgent");

        // Reminder should be due at 16:30
        let due = db.get_due_reminders("2026-12-14T16:30").unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].0.id, task.id);

        // Mark sent -> no longer due
        db.mark_reminder_sent(&task.id).unwrap();
        assert!(db.get_due_reminders("2026-12-14T16:35").unwrap().is_empty());

        // Snooze -> resets reminder_sent and moves time forward
        let next = db.snooze_task_reminder(&task.id, 15).unwrap();
        assert!(!next.is_empty());

        // Move task to another stage
        db.move_task(MoveTaskInput {
            task_id: task.id.clone(),
            target_stage_id: doing_id.clone(),
            target_position: 0,
        })
        .unwrap();

        let board_after = db.get_board().unwrap();
        let moved = board_after.tasks.iter().find(|t| t.id == task.id).unwrap();
        assert_eq!(moved.stage_id, doing_id);
        assert_eq!(moved.position, 0);

        // Complete task moves it to done stage
        db.complete_task(&task.id).unwrap();
        let board_done = db.get_board().unwrap();
        let done_task = board_done.tasks.iter().find(|t| t.id == task.id).unwrap();
        assert_eq!(done_task.stage_id, board_done.stages[3].id);
        assert!(done_task.reminder_sent);
    }
}
