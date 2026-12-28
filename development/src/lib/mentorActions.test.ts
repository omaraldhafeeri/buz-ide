import { describe, expect, it } from "vitest";
import { stripAndExtractMentorActions } from "./mentorActions";
import { highlightCodeTokens } from "./codeHighlight";

describe("Mentor actions parser and editor-matched code highlighter", () => {
  it("extracts <buz_todo> set_tasks and strips raw JSON from visible text", () => {
    const raw = [
      "Great plan! Let's start with step 1.",
      "",
      '<buz_todo>{"action":"set_tasks","tasks":[{"title":"Declare variables","description":"Add two int variables."}]}</buz_todo>',
    ].join("\n");

    const res = stripAndExtractMentorActions(raw, false);
    expect(res.cleanText).toBe("Great plan! Let's start with step 1.");
    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]).toEqual({
      action: "set_tasks",
      tasks: [{ title: "Declare variables", description: "Add two int variables." }],
    });
  });

  it("hides partial <buz_todo> tags cleanly while streaming", () => {
    const partial = 'Step 1 is ready.\n<buz_todo>{"action":"add_tasks"';
    const res = stripAndExtractMentorActions(partial, true);
    expect(res.cleanText).toBe("Step 1 is ready.");
    expect(res.actions).toHaveLength(0);
  });

  it("parses complete_tasks action by taskIds or titles", () => {
    const raw =
      'Nice work!\n<buz_todo>{"action":"complete_tasks","taskIds":["task-1"]}</buz_todo>';
    const res = stripAndExtractMentorActions(raw, false);
    expect(res.cleanText).toBe("Nice work!");
    expect(res.actions).toEqual([
      { action: "complete_tasks", taskIds: ["task-1"], titles: [] },
    ]);
  });

  it("highlights Java code using exact editorTheme.ts GitHub Dark colors", () => {
    const tokens = highlightCodeTokens(
      'public class Main { System.out.println("Hi"); }',
      "java"
    );
    const hasKeywordColor = tokens.some(
      (t) => t.text.includes("public") && t.style?.color === "#ff7b72"
    );
    const hasStringColor = tokens.some(
      (t) => t.text.includes('"Hi"') && t.style?.color === "#a5d6ff"
    );
    expect(hasKeywordColor).toBe(true);
    expect(hasStringColor).toBe(true);
  });
});
