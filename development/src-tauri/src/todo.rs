use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AtomicSubtask {
    pub id: String,
    pub title_en: String,
    pub description: String,
    #[serde(default)]
    pub completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AtomicTask {
    pub id: String,
    pub title_en: String,
    pub description: String,
    /// "pending" | "in_progress" | "done"
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub split_count: u8,
    #[serde(default)]
    pub subtasks: Vec<AtomicSubtask>,
}

fn default_status() -> String {
    "pending".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffSyncResult {
    #[serde(default)]
    pub completed_task_ids: Vec<String>,
    #[serde(default)]
    pub completed_subtask_ids: Vec<String>,
    #[serde(default)]
    pub feedback: String,
}

#[derive(Debug, Deserialize)]
struct PlanResponseRaw {
    tasks: Vec<TaskItemRaw>,
}

#[derive(Debug, Deserialize)]
struct TaskItemRaw {
    #[serde(default)]
    id: String,
    #[serde(alias = "titleEn", alias = "title_en", alias = "title")]
    title_en: String,
    #[serde(default)]
    description: String,
}

#[derive(Debug, Deserialize)]
struct SplitResponseRaw {
    #[serde(alias = "steps", alias = "tasks")]
    subtasks: Vec<TaskItemRaw>,
}

fn language_instruction(chat_language: &str) -> &'static str {
    match chat_language.trim().to_lowercase().as_str() {
        "ar" | "arabic" => {
            "Write descriptions and feedback in clear, natural Arabic (keeping technical identifiers in English)."
        }
        "en" | "english" => "Write descriptions and feedback in concise English.",
        _ => {
            "Match the language of the user's goal or parent task description: write concise English when the goal/task is in English, or clear, natural Arabic when it is in Arabic (default to concise English if ambiguous)."
        }
    }
}

pub fn build_plan_generation_prompt(goal: &str, docs_content: &str, chat_language: &str) -> String {
    let lang = language_instruction(chat_language);
    let mut prompt = format!(
        "Break the following software goal into 4 to 7 small, human-executable atomic coding tasks.\n\
         RULES:\n\
         - NEVER write solution code.\n\
         - Every task `titleEn` MUST be short and in English (3 to 7 words).\n\
         - Order tasks strictly from first to last in natural coding/execution order so even a beginner can follow step by step.\n\
         - Keep each `description` simple, clear, and jargon-free (1 short sentence; do not add advanced edge cases unless the goal asks for them).\n\
         - {lang}\n\
         - Return ONLY valid JSON with this exact schema:\n\
         {{\"tasks\":[{{\"id\":\"task-1\",\"titleEn\":\"...\",\"description\":\"...\"}}]}}\n\n\
         GOAL:\n{goal}"
    );
    if !docs_content.trim().is_empty() {
        prompt.push_str(&format!("\n\nPLANNING DOCUMENTS PROVIDED BY USER:\n{docs_content}"));
    }
    prompt
}

pub fn build_diff_sync_prompt(
    tasks: &[AtomicTask],
    unified_diff: &str,
    chat_language: &str,
) -> String {
    let lang = language_instruction(chat_language);
    let tasks_json = serde_json::to_string(tasks).unwrap_or_else(|_| "[]".into());
    format!(
        "Review the user's recent code diff against the current Atomic To-Do list.\n\
         RULES:\n\
         - Mark a task or subtask as completed ONLY if the diff clearly implements it.\n\
         - NEVER write solution code in your feedback.\n\
         - {lang}\n\
         - Return ONLY valid JSON with this exact schema:\n\
         {{\"completedTaskIds\":[\"task-1\"],\"completedSubtaskIds\":[],\"feedback\":\"short encouraging review or hint\"}}\n\n\
         CURRENT TASKS:\n{tasks_json}\n\n\
         CODE DIFF:\n```diff\n{unified_diff}\n```"
    )
}

pub fn build_stuck_split_prompt(
    task: &AtomicTask,
    current_snippet: Option<&str>,
    chat_language: &str,
) -> String {
    let lang = language_instruction(chat_language);
    let snippet_block = current_snippet
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("\n\nCURRENT CODE SNIPPET:\n```\n{s}\n```"))
        .unwrap_or_default();

    format!(
        "The developer has been working on this atomic task for a while without finishing it.\n\
         Split it into 2 or 3 smaller, simpler, bite-sized sub-steps so they can make immediate progress.\n\
         RULES:\n\
         - NEVER write the solution code.\n\
         - Every subtask `titleEn` MUST be short and in English.\n\
         - Order subtasks strictly in the exact top-to-bottom sequence the developer should write them (step 1 first, then step 2, then step 3).\n\
         - Keep each `description` simple, beginner-friendly, and clear (1 short sentence describing one obvious action without unnecessary jargon or complex edge cases).\n\
         - {lang}\n\
         - Return ONLY valid JSON with this exact schema:\n\
         {{\"subtasks\":[{{\"id\":\"sub-1\",\"titleEn\":\"...\",\"description\":\"...\"}}]}}\n\n\
         STUCK TASK:\n- Title: {}\n- Description: {}{snippet_block}",
        task.title_en, task.description
    )
}

/// Extracts the outermost JSON object from an LLM response (handling markdown code fences or prose).
pub fn extract_json_block(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end >= start {
        Some(&raw[start..=end])
    } else {
        None
    }
}

pub fn parse_tasks_from_llm(raw: &str) -> Result<Vec<AtomicTask>, String> {
    let json_str = extract_json_block(raw).ok_or_else(|| "No JSON object found in model reply".to_string())?;
    let parsed: PlanResponseRaw =
        serde_json::from_str(json_str).map_err(|e| format!("Invalid plan JSON: {e}"))?;

    if parsed.tasks.is_empty() {
        return Err("Model returned an empty task list".to_string());
    }

    Ok(parsed
        .tasks
        .into_iter()
        .enumerate()
        .map(|(idx, item)| AtomicTask {
            id: if item.id.trim().is_empty() {
                format!("task-{}", idx + 1)
            } else {
                item.id
            },
            title_en: item.title_en.trim().to_string(),
            description: item.description.trim().to_string(),
            status: if idx == 0 {
                "in_progress".to_string()
            } else {
                "pending".to_string()
            },
            split_count: 0,
            subtasks: Vec::new(),
        })
        .collect())
}

pub fn parse_subtasks_from_llm(parent_id: &str, split_round: u8, raw: &str) -> Result<Vec<AtomicSubtask>, String> {
    let json_str = extract_json_block(raw).ok_or_else(|| "No JSON object found in split reply".to_string())?;
    let parsed: SplitResponseRaw =
        serde_json::from_str(json_str).map_err(|e| format!("Invalid subtasks JSON: {e}"))?;

    if parsed.subtasks.is_empty() {
        return Err("Model returned an empty subtask list".to_string());
    }

    Ok(parsed
        .subtasks
        .into_iter()
        .enumerate()
        .map(|(idx, item)| AtomicSubtask {
            id: format!("{parent_id}-s{split_round}-{}", idx + 1),
            title_en: item.title_en.trim().to_string(),
            description: item.description.trim().to_string(),
            completed: false,
        })
        .collect())
}

pub fn parse_diff_sync_result(raw: &str) -> Result<DiffSyncResult, String> {
    let json_str = extract_json_block(raw).ok_or_else(|| "No JSON object found in diff sync reply".to_string())?;
    serde_json::from_str(json_str).map_err(|e| format!("Invalid diff sync JSON: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn language_instruction_respects_ar_en_and_auto() {
        assert!(language_instruction("ar").contains("clear, natural Arabic"));
        assert!(language_instruction("en").contains("concise English"));
        assert!(language_instruction("auto").contains("Match the language of the user's goal"));
    }

    #[test]
    fn parses_fenced_plan_json_with_english_titles_and_arabic_descriptions() {
        let reply = r#"Here is your plan:
```json
{
  "tasks": [
    {"id": "t1", "titleEn": "Define User Struct", "description": "أنشئ بنية بيانات المستخدم بالحقول الأساسية."},
    {"id": "t2", "titleEn": "Validate Input Fields", "description": "تحقق من صحة البريد الإلكتروني قبل الحفظ."}
  ]
}
```"#;

        let tasks = parse_tasks_from_llm(reply).expect("should parse plan");
        assert_eq!(tasks.len(), 2);
        assert_eq!(tasks[0].title_en, "Define User Struct");
        assert_eq!(tasks[0].status, "in_progress");
        assert_eq!(tasks[1].status, "pending");
        assert!(tasks[0].description.contains("بنية بيانات"));
    }

    #[test]
    fn parses_subtasks_and_assigns_deterministic_ids() {
        let reply = r#"{"subtasks":[{"titleEn":"Parse CLI Args","description":"اقرأ المدخلات من سطر الأوامر."},{"titleEn":"Handle Empty Input","description":"أرجع رسالة خطأ واضحة إذا كان الإدخال فارغاً."}]}"#;
        let subs = parse_subtasks_from_llm("task-1", 1, reply).expect("should parse subtasks");
        assert_eq!(subs.len(), 2);
        assert_eq!(subs[0].id, "task-1-s1-1");
        assert_eq!(subs[1].id, "task-1-s1-2");
        assert!(!subs[0].completed);
    }

    #[test]
    fn parses_diff_sync_json_cleanly() {
        let reply = r#"{"completedTaskIds":["t1"],"completedSubtaskIds":["t1-s1-1"],"feedback":"أحسنت! تم تنفيذ البنية الأساسية بنجاح."}"#;
        let sync = parse_diff_sync_result(reply).expect("should parse diff sync");
        assert_eq!(sync.completed_task_ids, vec!["t1".to_string()]);
        assert_eq!(sync.completed_subtask_ids, vec!["t1-s1-1".to_string()]);
        assert!(sync.feedback.contains("أحسنت"));
    }
}
