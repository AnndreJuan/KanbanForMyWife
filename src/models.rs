use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stage {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub position: i32,
    pub is_done: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtask {
    pub id: String,
    pub task_id: String,
    pub title: String,
    pub done: bool,
    pub position: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub stage_id: String,
    pub title: String,
    pub description: String,
    pub priority: String,
    pub tags: Vec<String>,
    pub due_at: Option<String>,
    pub reminder_at: Option<String>,
    pub reminder_sent: bool,
    pub position: i32,
    pub created_at: String,
    pub updated_at: String,
    pub subtasks: Vec<Subtask>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub minimize_to_tray: bool,
    pub sound_enabled: bool,
    pub global_shortcut: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".to_string(),
            minimize_to_tray: true,
            sound_enabled: true,
            global_shortcut: "Ctrl+Shift+N".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardData {
    pub stages: Vec<Stage>,
    pub tasks: Vec<Task>,
    pub settings: AppSettings,
    pub db_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStageInput {
    pub name: String,
    pub color: String,
    pub icon: String,
    pub is_done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStageInput {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub is_done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtaskInput {
    pub id: Option<String>,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskInput {
    pub stage_id: String,
    pub title: String,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub tags: Option<Vec<String>>,
    pub due_at: Option<String>,
    pub reminder_at: Option<String>,
    pub subtasks: Option<Vec<SubtaskInput>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskInput {
    pub id: String,
    pub stage_id: String,
    pub title: String,
    pub description: String,
    pub priority: String,
    pub tags: Vec<String>,
    pub due_at: Option<String>,
    pub reminder_at: Option<String>,
    pub subtasks: Vec<SubtaskInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTaskInput {
    pub task_id: String,
    pub target_stage_id: String,
    pub target_position: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderEventPayload {
    pub task_id: String,
    pub title: String,
    pub stage_name: String,
    pub priority: String,
    pub reminder_at: String,
}
