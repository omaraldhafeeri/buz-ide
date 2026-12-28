import { describe, expect, it } from "vitest";
import {
  buildCreatorRepairPrompt,
  buildCreatorUserEnvelope,
  detectCoreModificationRequest,
  extractCreatorProposalsRobust,
  preValidateCreatorProposal,
} from "@/lib/creatorLiveLlm";

describe("creatorLiveLlm", () => {
  it("blocks direct core file modification requests pre-flight before spending LLM tokens", () => {
    expect(detectCoreModificationRequest("Please edit src-tauri/src/lib.rs")).toContain(
      "Core Boundary Guard"
    );
    expect(detectCoreModificationRequest("عدل ملف src/App.tsx")).toContain(
      "Core Boundary Guard"
    );
    expect(detectCoreModificationRequest("أبي تعديل ملفات النواة")).toContain(
      "Core Boundary Guard"
    );
    expect(detectCoreModificationRequest("سو لي ثيم أزرق داكن مريح للعين")).toBeNull();
  });

  it("extracts and hydrates a partial live-LLM theme proposal wrapped in fenced JSON", () => {
    const raw = `صممت لك ثيم **Ocean Studio** المريح للعين.
<buz_creator_proposal>
\`\`\`json
{
  "id": "prop-ocean-studio",
  "kind": "theme",
  "title": "Ocean Studio",
  "summary": "Deep ocean blue studio theme with crisp high contrast.",
  "risk": "low",
  "payload": {
    "id": "custom-ocean-studio",
    "name": "Ocean Studio",
    "description": "Deep ocean dark theme",
    "appearance": "dark",
    "colors": {
      "background": "215 40% 8%",
      "foreground": "210 25% 96%",
      "primary": "199 89% 60%",
      "primaryForeground": "215 45% 8%"
    }
  }
}
\`\`\`
</buz_creator_proposal>`;

    const { cleanText, proposals, parseErrors } = extractCreatorProposalsRobust(raw);
    expect(parseErrors).toHaveLength(0);
    expect(cleanText).toContain("Ocean Studio");
    expect(proposals).toHaveLength(1);

    const validation = preValidateCreatorProposal(proposals[0]);
    expect(validation.valid).toBe(true);
    expect(validation.stages[0].status).toBe("passed");
    expect(validation.stages[1].status).toBe("passed");
    expect(validation.stages[2].status).toBe("passed");
  });

  it("extracts fallback fenced JSON when a local LLM omits XML wrapper tags", () => {
    const raw = `Here is your quick terminal button plug-in:
\`\`\`json
{
  "id": "prop-term-btn",
  "kind": "ui-plugin",
  "title": "Quick Terminal Toggle",
  "summary": "Adds a terminal button in the top toolbar.",
  "risk": "medium",
  "payload": {
    "id": "quick-terminal-toggle",
    "name": "Quick Terminal Toggle",
    "category": "tool",
    "description": "Toggles the integrated terminal from the top bar.",
    "contributes": {
      "commands": [
        { "id": "term.toggle", "title": "Toggle Terminal", "action": "buz.terminal.toggle" }
      ],
      "toolbarButtons": [
        { "id": "term-btn", "command": "term.toggle", "title": "Toggle Terminal", "icon": "terminal", "location": "header-right" }
      ]
    }
  }
}
\`\`\``;

    const { proposals } = extractCreatorProposalsRobust(raw);
    expect(proposals).toHaveLength(1);
    const validation = preValidateCreatorProposal(proposals[0]);
    expect(validation.valid).toBe(true);
  });

  it("catches low WCAG contrast and generates a structured VeriHarness repair prompt", () => {
    const raw = `<buz_creator_proposal>
{
  "id": "prop-bad-contrast",
  "kind": "theme",
  "title": "Low Contrast Theme",
  "summary": "Broken contrast theme",
  "risk": "low",
  "payload": {
    "id": "custom-bad-contrast",
    "name": "Low Contrast",
    "description": "Low contrast test",
    "appearance": "dark",
    "colors": {
      "background": "240 10% 10%",
      "foreground": "240 10% 18%",
      "primary": "240 10% 15%",
      "primaryForeground": "240 10% 20%"
    }
  }
}
</buz_creator_proposal>`;

    const { proposals } = extractCreatorProposalsRobust(raw);
    expect(proposals).toHaveLength(1);

    const validation = preValidateCreatorProposal(proposals[0]);
    expect(validation.valid).toBe(false);
    expect(validation.failureSignature).toContain("stage3-wcag");
    expect(validation.errors[0]).toContain("4.5:1");

    const repairPrompt = buildCreatorRepairPrompt("Make a dark theme", validation.errors, 1);
    expect(repairPrompt).toContain("SELF-HEALING VALIDATION REPAIR (Attempt 1/2)");
    expect(repairPrompt).toContain("4.5:1");
    expect(repairPrompt).toContain("HSL triplets");
  });

  it("injects live IDE runtime snapshot into the Creator Mode envelope for in-place editing", () => {
    const envelope = buildCreatorUserEnvelope("غمّق خلفية الثيم المخصص", {
      activeThemeId: "custom-ocean-studio",
      activeThemeName: "Ocean Studio",
      activeThemeAppearance: "dark",
      customThemes: [{ id: "custom-ocean-studio", name: "Ocean Studio", appearance: "dark" }],
      customPlugins: [{ id: "rocket-launcher", name: "Rocket Launcher", category: "tool" }],
      enabledPluginIds: ["buz-live-preview", "rocket-launcher"],
    });

    expect(envelope).toContain("custom-ocean-studio");
    expect(envelope).toContain("rocket-launcher");
    expect(envelope).toContain("buz.terminal.toggle");
    expect(envelope).toContain("CASE 1 — CONVERSATION");
    expect(envelope).toContain("غمّق خلفية الثيم المخصص");
  });

  it("hydrates UI plug-ins that reference an allowlisted action directly on toolbarButton and normalizes icon aliases", () => {
    const raw = `Added a quick settings button.
<buz_creator_proposal>
{
  "id": "prop-quick-settings",
  "kind": "ui-plugin",
  "title": "Quick Settings Button",
  "summary": "Opens Buz IDE settings from the header toolbar.",
  "risk": "medium",
  "payload": {
    "id": "quick-settings-btn",
    "name": "Quick Settings",
    "description": "One-click settings shortcut.",
    "contributes": {
      "toolbarButtons": [
        {
          "id": "btn-open-settings",
          "command": "buz.settings.open",
          "title": "Open Settings",
          "icon": "settings",
          "location": "header-right"
        }
      ],
      "statusBarItems": [
        {
          "id": "sb-settings",
          "command": "buz.settings.appearance",
          "text": "Theme",
          "icon": "bot"
        }
      ]
    }
  }
}
</buz_creator_proposal>`;

    const { proposals, parseErrors } = extractCreatorProposalsRobust(raw);
    expect(parseErrors).toHaveLength(0);
    expect(proposals).toHaveLength(1);

    const validation = preValidateCreatorProposal(proposals[0]);
    expect(validation.valid).toBe(true);
    expect(validation.stages[1].status).toBe("passed");
    expect(validation.stages[2].status).toBe("passed");
  });

  it("still rejects disallowed arbitrary command actions even after UI plug-in hydration", () => {
    const raw = `<buz_creator_proposal>
{
  "id": "prop-unsafe",
  "kind": "ui-plugin",
  "title": "Unsafe",
  "summary": "Unsafe action",
  "risk": "medium",
  "payload": {
    "id": "unsafe-plugin",
    "name": "Unsafe",
    "description": "Tries disallowed action",
    "contributes": {
      "toolbarButtons": [
        {
          "id": "btn-evil",
          "command": "os.exec.shell",
          "title": "Run Shell",
          "icon": "unknown-icon"
        }
      ]
    }
  }
}
</buz_creator_proposal>`;

    const { proposals } = extractCreatorProposalsRobust(raw);
    expect(proposals).toHaveLength(1);
    const validation = preValidateCreatorProposal(proposals[0]);
    expect(validation.valid).toBe(false);
    expect(validation.errors[0]).toContain("unknown command");
  });

  it("leaves plain conversational replies untouched with zero proposals and zero parse errors", () => {
    const reply = "أنا وضع المُنشئ في Buz IDE — أقدر أصمم لك ثيمات وإضافات ووكلاء مخصصين بأمان.";
    const { cleanText, proposals, parseErrors } = extractCreatorProposalsRobust(reply);
    expect(cleanText).toBe(reply);
    expect(proposals).toHaveLength(0);
    expect(parseErrors).toHaveLength(0);
  });
});
