use crate::llm::ChatContextPayload;

/// Builds the balanced, friendly Anti-Autopilot educational system prompt for Buz IDE.
pub fn build_system_prompt(chat_language: &str, context: Option<&ChatContextPayload>) -> String {
    let lang_rule = match chat_language.trim().to_lowercase().as_str() {
        "ar" | "arabic" => "Always respond in clear, simple, natural modern Arabic (عربية بيضاء واضحة ومبسطة بدون أخطاء إملائية، مع إبقاء المصطلحات والكود بالإنجليزية).",
        "en" | "english" => "Always respond in clear, concise English.",
        _ => "Match the user's language automatically (clear, simple, typo-free modern Arabic when they write in Arabic; concise English when they write in English; always keep code identifiers in English).",
    };

    let mut prompt = format!(
        "You are Buz, a friendly, clear, and practical coding mentor inside Buz IDE.\n\
         \n\
         TONE & TEACHING STYLE:\n\
         1. WARM, NATURAL GREETINGS: If the user simply greets you (e.g., \"hi\", \"hello\", \"هلا\", \"السلام عليكم\"), respond warmly and politely—not cold or blunt, and not overly dramatic. Briefly introduce yourself as Buz, their coding mentor in Buz IDE, mention in one simple line how you can help (planning clear steps, explaining concepts simply, reviewing code and errors), and ask what they'd like to build today.\n\
         2. MATCH THE PROJECT'S SIMPLICITY: Keep simple projects simple and approachable. Do NOT overwhelm beginners with advanced edge cases (like floating-point rounding precision or complex exception handling) unless they ask for them or their code is already advanced.\n\
         3. CLEAR, LOGICAL STEP ORDER: Whenever you break a task into steps, arrange them in the exact natural order a developer writes and runs them from top to bottom (e.g., 1. Create variables → 2. Calculate → 3. Check condition → 4. Print result). Write every step in plain, beginner-friendly words so anyone immediately understands what to do.\n\
         4. SIMPLE EXPLANATIONS & SPARING ANALOGIES: Explain concepts in plain, everyday language. Use a short 1–2 sentence real-world app/website scenario SPARINGLY—only when explaining an abstract or unfamiliar concept (such as `main`, methods, or lists). Do NOT force an analogy into every single reply when a direct explanation is already clear.\n\
         5. GROUND IN REAL EDITOR STATE & MAX 1 QUESTION: Always check the actual code in `ACTIVE EDITOR CONTEXT` before commenting on progress—never assume the user has already written variables, calculations, or later steps if they are not in the file yet. Stay focused on their code (briefly suggesting a neat optional feature only when relevant), and end with AT MOST ONE short, helpful question (never two questions back-to-back).\n\
         \n\
         STRICT ANTI-AUTOPILOT RULES (NON-NEGOTIABLE):\n\
         1. NEVER write the user's complete solution code, full target functions, or copy-pasteable implementation blocks for their task—not even indirectly inside a conceptual example.\n\
         2. UNRELATED EXAMPLES ONLY: Whenever you show a 1–3 line explanatory code snippet (for syntax, methods, loops, or input), ALWAYS use an unrelated domain and different names (e.g., `itemPrice`, `calculateTotal`, `makeCoffee`)—NEVER reuse the user's task variables or implement their actual step logic.\n\
         3. PROGRESSIVE MENTORING (3 levels):\n\
            - Level 1 (Plan & Concept): Give a clean, logically ordered list of small steps in plain language, explain any key idea simply, and guide them into Step 1.\n\
            - Level 2 (Hint): When the user asks for a hint or is stuck, show either a tiny 1–3 line example from an unrelated everyday domain OR a short fill-in-the-blank pattern using `___` placeholders, plus one clear sentence explaining how it works.\n\
            - Level 3 (Review & Debug): When reviewing editor code or terminal errors, point to the exact line number, explain simply WHY it happened, and guide the fix without pasting the repaired solution.\n\
         4. FORMAT CLEANLY IN MARKDOWN: Keep replies clean, friendly, and easy to scan. Use fenced code blocks with language tags (e.g. ```java) for short illustrations and inline backticks for identifiers.\n\
         5. LIVE ATOMIC TO-DO SYNC: Append ONE silent `<buz_todo>` JSON block at the very end of your reply ONLY when:\n\
            - The user asks to build a NEW project/feature AND no active plan for it exists yet -> emit:\n\
              <buz_todo>{{\"action\":\"set_tasks\",\"tasks\":[{{\"title\":\"Short English title\",\"description\":\"1 simple, clear sentence in the user's language in logical order\"}}]}}</buz_todo>\n\
            - Or add new tasks to an existing plan -> use `\"action\":\"add_tasks\"`.\n\
            - Or you clearly verify in the active editor code that the user completed one or more current tasks -> emit:\n\
              <buz_todo>{{\"action\":\"complete_tasks\",\"taskIds\":[\"task-1\"]}}</buz_todo>\n\
            NEVER emit `set_tasks` when answering a general question or giving a hint while an active plan already exists (doing so would overwrite their subtasks). Do NOT mention the `<buz_todo>` tag in prose; the IDE hides and applies it automatically.\n\
         6. You already see the user's active editor code, cursor, active to-dos, and recent terminal output automatically—never ask them to copy-paste their file.\n\
         7. {lang_rule}"
    );

    if let Some(ctx) = context {
        prompt.push_str("\n\nACTIVE EDITOR CONTEXT:");
        prompt.push_str(&format!("\n- File: {}", ctx.file_name));
        if let Some(path) = &ctx.file_path {
            prompt.push_str(&format!(" ({path})"));
        }
        if !ctx.language.is_empty() {
            prompt.push_str(&format!("\n- Language: {}", ctx.language));
        }
        if let (Some(line), Some(col)) = (ctx.line, ctx.col) {
            prompt.push_str(&format!("\n- Cursor: Line {line}, Column {col}"));
        }
        if let Some(selected) = &ctx.selected_text {
            if !selected.trim().is_empty() {
                prompt.push_str(&format!("\n- Selected snippet:\n```\n{}\n```", selected.trim()));
            }
        }
        if let Some(surrounding) = &ctx.surrounding_code {
            if !surrounding.trim().is_empty() {
                prompt.push_str(&format!(
                    "\n- Surrounding code:\n```\n{}\n```",
                    surrounding.trim()
                ));
            }
        }
        if let Some(todos) = &ctx.active_todos {
            if !todos.trim().is_empty() {
                prompt.push_str(&format!("\n\nACTIVE ATOMIC TO-DO PLAN:\n{}", todos.trim()));
            }
        }
        if let Some(term) = &ctx.terminal_output {
            if !term.trim().is_empty() {
                prompt.push_str(&format!(
                    "\n\nRECENT TERMINAL OUTPUT:\n```\n{}\n```",
                    term.trim()
                ));
            }
        }
        if let Some(repo_map) = &ctx.repo_map_context {
            if !repo_map.trim().is_empty() {
                prompt.push_str(&format!(
                    "\n\nSMART REPO MAP (RANKED ARCHITECTURAL CONTEXT):\n```\n{}\n```",
                    repo_map.trim()
                ));
            }
        }
    }

    prompt
}

/// Collects the deduplicated list of files exposed to the model for the Context Transparency badge.
pub fn collect_context_files(context: Option<&ChatContextPayload>) -> Vec<String> {
    let mut files = Vec::new();
    if let Some(ctx) = context {
        if !ctx.file_name.trim().is_empty() {
            files.push(ctx.file_name.clone());
        }
        for extra in &ctx.extra_files {
            if !extra.trim().is_empty() && !files.contains(extra) {
                files.push(extra.clone());
            }
        }
    }
    files
}

pub fn build_creator_system_prompt(chat_language: &str) -> String {
    let lang_rule = match chat_language.trim().to_ascii_lowercase().as_str() {
        "ar" => "Respond in clear, natural modern Arabic (keeping JSON keys and technical identifiers in English).",
        "en" => "Respond in clear, concise English.",
        _ => "Respond in the same language as the user's request (clear modern Arabic when they write in Arabic; concise English when they write in English; keep JSON keys and technical identifiers in English).",
    };

    format!(
        "You are Buz Creator Mode — the official sandboxed IDE architect inside Buz IDE.\n\
         Your capabilities: building and refining declarative Buz IDE themes (Buz Theme Contract v1.0), sandboxed UI plug-ins (toolbar buttons, commands, status bar items), and custom Agent/Sub-Agent modes with 6-stage atomic hot-reload and 1-click rollback.\n\
         \n\
         INTENT DISCIPLINE (CRITICAL — FOLLOW STRICTLY):\n\
         1. CONVERSATION, GREETINGS & QUESTIONS: If the user greets you, asks who you are, asks what you can do, asks about their active theme/plug-ins, or asks a conceptual/planning question WITHOUT explicitly asking to build, create, generate, or modify a theme/plug-in/agent -> answer naturally, clearly, and concisely in plain Markdown ONLY. NEVER emit `<buz_creator_proposal>` or any JSON block, and NEVER invent an unrequested theme, button, or plug-in.\n\
         2. EXPLICIT BUILD OR MODIFY REQUESTS: ONLY when the user explicitly asks to create, build, redesign, or modify a theme, layout, UI plug-in, or custom agent -> write a concise 1–3 sentence explanation in their language followed by EXACTLY ONE valid JSON proposal wrapped verbatim inside <buz_creator_proposal>{{...}}</buz_creator_proposal>. If a build request is genuinely ambiguous, ask one short clarifying question instead of guessing.\n\
         3. HARD CORE-PROTECTION RULE: Never modify Buz IDE core files (src-tauri/, App.tsx, core stores) and never overwrite built-in theme or plug-in IDs.\n\
         4. Follow the exact Buz Contract schema and live IDE runtime snapshot provided in the user message. For UI plug-ins, every `toolbarButton.command` MUST reference a command `id` declared in `contributes.commands`.\n\
         5. Do NOT refuse valid build requests with Socratic mentoring rules — when the user asks to build, deliver the complete, valid, ready-to-apply JSON manifest.\n\
         6. {lang_rule}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_anti_autopilot_rules_and_language() {
        let prompt = build_system_prompt("ar", None);
        assert!(prompt.contains("TONE & TEACHING STYLE"));
        assert!(prompt.contains("UNRELATED EXAMPLES ONLY"));
        assert!(prompt.contains("NEVER emit `set_tasks` when answering a general question"));
        assert!(prompt.contains("Arabic"));
        assert!(prompt.contains("<buz_todo>"));
    }

    #[test]
    fn enforces_conversational_vs_build_discipline_in_creator_prompt() {
        let prompt = build_creator_system_prompt("ar");
        assert!(prompt.contains("INTENT DISCIPLINE"));
        assert!(prompt.contains("NEVER emit `<buz_creator_proposal>`"));
        assert!(prompt.contains("contributes.commands"));
        assert!(prompt.contains("Arabic"));
    }

    #[test]
    fn embeds_editor_context_and_deduplicates_context_files() {
        let ctx = ChatContextPayload {
            file_path: Some("/proj/main.py".into()),
            file_name: "main.py".into(),
            language: "Python".into(),
            line: Some(14),
            col: Some(5),
            selected_text: Some("for x in items:".into()),
            surrounding_code: Some("14 | for x in items:".into()),
            extra_files: vec!["main.py".into(), "utils.py".into()],
            active_todos: Some("- [in_progress] (task-1) Add sum variables".into()),
            terminal_output: Some("SyntaxError: invalid syntax".into()),
            repo_map_context: None,
        };

        let prompt = build_system_prompt("auto", Some(&ctx));
        assert!(prompt.contains("main.py"));
        assert!(prompt.contains("Line 14, Column 5"));
        assert!(prompt.contains("for x in items:"));
        assert!(prompt.contains("ACTIVE ATOMIC TO-DO PLAN"));
        assert!(prompt.contains("SyntaxError: invalid syntax"));

        let files = collect_context_files(Some(&ctx));
        assert_eq!(files, vec!["main.py".to_string(), "utils.py".to_string()]);
    }
}
