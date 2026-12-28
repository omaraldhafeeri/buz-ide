export interface MentorTodoTaskInput {
  title: string;
  description: string;
}

export type MentorTodoAction =
  | { action: "set_tasks"; tasks: MentorTodoTaskInput[] }
  | { action: "add_tasks"; tasks: MentorTodoTaskInput[] }
  | { action: "complete_tasks"; taskIds?: string[]; titles?: string[] };

export interface ParsedMentorResponse {
  cleanText: string;
  actions: MentorTodoAction[];
}

const COMPLETE_BLOCK_RE = /<buz_todo>([\s\S]*?)<\/buz_todo>/gi;
const OPEN_TAG_RE = /<buz_todo>[\s\S]*$/i;

function sanitizeTaskList(raw: unknown): MentorTodoTaskInput[] {
  if (!Array.isArray(raw)) return [];
  const out: MentorTodoTaskInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const description =
      typeof obj.description === "string" ? obj.description.trim() : "";
    if (title) {
      out.push({
        title,
        description: description || title,
      });
    }
  }
  return out;
}

function parseSingleAction(rawJson: string): MentorTodoAction | null {
  const cleaned = rawJson
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .replace(/,\s*([}\]])/g, "$1");

  if (!cleaned) return null;

  try {
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const action = typeof parsed.action === "string" ? parsed.action.trim().toLowerCase() : "";

    if (action === "set_tasks" || action === "add_tasks") {
      const tasks = sanitizeTaskList(parsed.tasks);
      if (tasks.length === 0) return null;
      return { action, tasks };
    }

    if (action === "complete_tasks" || action === "complete_task") {
      const taskIds = Array.isArray(parsed.taskIds)
        ? parsed.taskIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : typeof parsed.taskId === "string" && parsed.taskId.trim()
        ? [parsed.taskId.trim()]
        : [];
      const titles = Array.isArray(parsed.titles)
        ? parsed.titles.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : typeof parsed.title === "string" && parsed.title.trim()
        ? [parsed.title.trim()]
        : [];

      if (taskIds.length === 0 && titles.length === 0) return null;
      return { action: "complete_tasks", taskIds, titles };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Strips `<buz_todo>...</buz_todo>` control blocks from assistant messages so
 * users never see raw JSON while streaming or reading, and extracts structured
 * Atomic To-Do sync actions.
 */
export function stripAndExtractMentorActions(
  rawContent: string,
  isStreaming = false
): ParsedMentorResponse {
  const actions: MentorTodoAction[] = [];

  let clean = rawContent.replace(COMPLETE_BLOCK_RE, (_match, inner: string) => {
    const parsed = parseSingleAction(inner);
    if (parsed) actions.push(parsed);
    return "";
  });

  if (isStreaming) {
    // Hide an in-progress `<buz_todo>...` tag until it closes
    clean = clean.replace(OPEN_TAG_RE, "");
    // Also hide partial opening prefix like `<buz_to` at the very end
    clean = clean.replace(/<buz(?:_t(?:o(?:d(?:o)?)?)?)?$/i, "");
  } else {
    // Strip any malformed unclosed `<buz_todo>` tail on final render
    clean = clean.replace(OPEN_TAG_RE, "");
  }

  return {
    cleanText: clean.replace(/\n{3,}/g, "\n\n").trimEnd(),
    actions,
  };
}
